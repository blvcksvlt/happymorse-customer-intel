import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// Session-task pages perform their own user check. Running auth.protect() on
// them would bounce a valid pending session back to Clerk's built-in task UI.
const isProtectedRoute = createRouteMatcher(["/home(.*)", "/onboarding(.*)"]);
const isClerkWebhook = createRouteMatcher(["/api/webhooks/clerk"]);

export default clerkMiddleware(async (auth, request) => {
  if (!isClerkWebhook(request) && isProtectedRoute(request)) await auth.protect();
});

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
    "/__clerk/(.*)",
  ],
};
