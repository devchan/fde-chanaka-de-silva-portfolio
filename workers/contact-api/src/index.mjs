import { EmailMessage } from "cloudflare:email";
import { handleContactRequest } from "./handler.mjs";

const worker = {
  async fetch(request, env) {
    return handleContactRequest(
      request,
      env,
      (from, to, raw) => new EmailMessage(from, to, raw)
    );
  },
};

export default worker;
