import { createOwnerTotpSecret } from "@happymorse/die/auth";

const secret = createOwnerTotpSecret();
const issuer = encodeURIComponent("Happy Morse DIE Console");
const account = encodeURIComponent(process.env.DIE_OWNER_USERNAME || "owner");
console.log(`DIE_OWNER_TOTP_SECRET=${secret}`);
console.log(`otpauth://totp/${issuer}:${account}?secret=${secret}&issuer=${issuer}&digits=6&period=30`);
