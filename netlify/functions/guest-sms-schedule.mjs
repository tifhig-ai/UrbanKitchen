import { createNetlifyGuestStore } from "./lib/guest-store.mjs";
import { runScheduler } from "./lib/guest-journey.mjs";
import { sendQuoMessage } from "./lib/quo.mjs";
import { guestRuntimeEnv } from "./lib/read-env.mjs";

// 15:00 UTC is 8:00 AM MST and 9:00 AM MDT, before the brunch rush.
export default async function handler() {
  const env = guestRuntimeEnv();
  const store = createNetlifyGuestStore(env);
  const summary = await runScheduler(store, {
    now: new Date(),
    env,
    origin: "https://urbankitchen-pg.com",
    send: (payload) => sendQuoMessage({ env, ...payload }),
  });
  console.log(JSON.stringify({ guestSms: summary, live: Boolean(env.QUO_API_KEY && env.QUO_FROM_NUMBER) }));
  return new Response(JSON.stringify(summary));
}

export const config = {
  schedule: "0 15 * * *",
};
