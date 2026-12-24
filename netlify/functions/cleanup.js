// Scheduled sweep: the same cleanup the Vercel cron called, run on Netlify's
// schedule instead. Idle rooms (an hour with no message) and rooms whose clock
// has passed are deleted by the app itself, so this only has to ask it to.
const SITE = "https://kosom-elmorshdeen-xcl.netlify.app";

exports.config = { schedule: "17 2 * * *" };

exports.handler = async () => {
  try {
    const res = await fetch(`${SITE}/api/cron/cleanup`, { headers: { "x-netlify-schedule": "1" } });
    const body = await res.text();
    console.log("cleanup", res.status, body.slice(0, 300));
    return { statusCode: 200, body: JSON.stringify({ status: res.status }) };
  } catch (error) {
    console.error("cleanup failed", error);
    return { statusCode: 500, body: JSON.stringify({ error: String(error) }) };
  }
};
