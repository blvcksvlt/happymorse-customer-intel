import {
  beginDirectoryWebhook,
  completeDirectoryWebhook,
  deleteDirectoryMembership,
  ensureDirectoryUser,
  failDirectoryWebhook,
  markDirectoryOrganizationDeleted,
  markDirectoryUserDeleted,
  touchDirectoryUser,
  upsertDirectoryMembership,
  upsertDirectoryOrganization,
  upsertDirectoryUser,
} from "@happymorse/database/account-directory";
import { verifyWebhook } from "@clerk/nextjs/webhooks";
import { NextRequest, NextResponse } from "next/server";
import { readLimitedText, RequestBodyTooLarge } from "@/lib/request-security";

function primaryEmail(data: { primary_email_address_id: string | null; email_addresses: Array<{ id: string; email_address: string }> }) {
  return data.email_addresses.find((email) => email.id === data.primary_email_address_id)?.email_address
    ?? data.email_addresses[0]?.email_address
    ?? "";
}

function timestamp(value?: number | null) {
  return value ? new Date(value) : null;
}

export async function POST(request: NextRequest) {
  let eventId = request.headers.get("svix-id") ?? "";
  let event: Awaited<ReturnType<typeof verifyWebhook>>;
  try {
    const rawBody = await readLimitedText(request);
    const verifiedRequest = new NextRequest(request.url, { method: "POST", headers: request.headers, body: rawBody });
    event = await verifyWebhook(verifiedRequest);
  } catch (error) {
    console.error("Clerk webhook signature rejected:", error);
    return NextResponse.json({ error: error instanceof RequestBodyTooLarge ? "Webhook payload is too large" : "Invalid Clerk webhook signature" }, { status: error instanceof RequestBodyTooLarge ? 413 : 400 });
  }
  try {
    eventId ||= request.headers.get("svix-id") ?? "";
    if (!eventId) throw new Error("Clerk webhook is missing its event ID");
    if (!await beginDirectoryWebhook(eventId, event.type)) return NextResponse.json({ ok: true, duplicate: true });

    switch (event.type) {
      case "user.created":
      case "user.updated": {
        const email = primaryEmail(event.data);
        if (!email) throw new Error(`Clerk user ${event.data.id} has no email address`);
        await upsertDirectoryUser({
          clerkUserId: event.data.id,
          primaryEmail: email,
          firstName: event.data.first_name,
          lastName: event.data.last_name,
          status: event.data.banned || event.data.locked ? "blocked" : "active",
          signedUpAt: new Date(event.data.created_at),
          lastAccessAt: timestamp(event.data.last_active_at ?? event.data.last_sign_in_at),
          clerkUpdatedAt: new Date(event.data.updated_at),
        });
        break;
      }
      case "user.deleted":
        if (event.data.id) await markDirectoryUserDeleted(event.data.id);
        break;
      case "session.created":
      case "session.ended":
      case "session.removed":
      case "session.revoked": {
        const user = event.data.user;
        if (user) {
          const email = primaryEmail(user);
          if (email) await upsertDirectoryUser({
            clerkUserId: user.id,
            primaryEmail: email,
            firstName: user.first_name,
            lastName: user.last_name,
            status: user.banned || user.locked ? "blocked" : "active",
            signedUpAt: new Date(user.created_at),
            lastAccessAt: timestamp(user.last_active_at ?? user.last_sign_in_at),
            clerkUpdatedAt: new Date(user.updated_at),
          });
          if (event.type === "session.created") await touchDirectoryUser(user.id, new Date(event.data.created_at));
        }
        break;
      }
      case "organization.created":
      case "organization.updated":
        await upsertDirectoryOrganization({
          clerkOrganizationId: event.data.id,
          name: event.data.name,
          slug: event.data.slug,
          clerkCreatedAt: new Date(event.data.created_at),
        });
        break;
      case "organization.deleted":
        if (event.data.id) await markDirectoryOrganizationDeleted(event.data.id);
        break;
      case "organizationMembership.created":
      case "organizationMembership.updated": {
        const membership = event.data;
        await upsertDirectoryOrganization({
          clerkOrganizationId: membership.organization.id,
          name: membership.organization.name,
          slug: membership.organization.slug,
          clerkCreatedAt: new Date(membership.organization.created_at),
        });
        await ensureDirectoryUser({
          clerkUserId: membership.public_user_data.user_id,
          primaryEmail: membership.public_user_data.identifier.includes("@") ? membership.public_user_data.identifier : `${membership.public_user_data.user_id}@unknown.invalid`,
          firstName: membership.public_user_data.first_name,
          lastName: membership.public_user_data.last_name,
          signedUpAt: new Date(membership.created_at),
        });
        await upsertDirectoryMembership({
          clerkUserId: membership.public_user_data.user_id,
          clerkOrganizationId: membership.organization.id,
          role: membership.role,
          joinedAt: new Date(membership.created_at),
        });
        break;
      }
      case "organizationMembership.deleted":
        await deleteDirectoryMembership(event.data.public_user_data.user_id, event.data.organization.id);
        break;
      default:
        break;
    }

    await completeDirectoryWebhook(eventId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (eventId) await failDirectoryWebhook(eventId, error).catch(() => undefined);
    console.error("Clerk webhook processing failed:", error);
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }
}
