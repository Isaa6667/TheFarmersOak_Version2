const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
});

const clean = (value, max) => String(value || "").replace(/[<>]/g, "").trim().slice(0, max);

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get("Origin");
  if (origin) {
    try {
      const host = new URL(origin).hostname;
      if (!/(^|\.)thefarmersoak\.co\.uk$|\.pages\.dev$/.test(host)) return json({ ok: false, error: "Invalid origin" }, 403);
    } catch {
      return json({ ok: false, error: "Invalid origin" }, 403);
    }
  }

  let data;
  try { data = await request.json(); } catch { return json({ ok: false, error: "Invalid request" }, 400); }
  if (data.website) return json({ ok: true });

  const applicationType = data.applicationType === "management" ? "management" : "trainee";
  const application = {
    robloxUsername: clean(data.robloxUsername, 50),
    discordUsername: clean(data.discordUsername, 50),
    discordId: clean(data.discordId, 20).replace(/[^0-9]/g, ""),
    role: applicationType === "management" ? "Management" : "Trainee",
    timezone: clean(data.timezone, 50),
    experience: clean(applicationType === "trainee" ? data.experience : data.mg_name, 3000),
    motivation: clean(applicationType === "trainee" ? data.whyJoin : data.mg_whyStaff, 3000),
    availability: String(applicationType === "trainee" ? data.activityScore : data.mg_activityScore || "").slice(0, 10),
    activityScore: Number(applicationType === "trainee" ? data.activityScore : data.mg_activityScore),
    ageConfirmed: clean(data.ageConfirmed, 10),
    answers: JSON.stringify(Object.fromEntries(Object.entries(data).filter(([key]) => key !== "website" && key !== "consent")))
  };

  if (!application.robloxUsername || !application.discordUsername || !application.role ||
      application.experience.length < 2 || application.motivation.length < 20 || !application.availability) {
    return json({ ok: false, error: "Please complete all required fields." }, 400);
  }
  if (applicationType === "management" && application.ageConfirmed !== "yes") {
    return json({ ok: false, error: "Management applicants must confirm they are 13 or older." }, 400);
  }
  if (!data.consent && data.consent !== "on") return json({ ok: false, error: "Consent is required." }, 400);
  if (!env.DB) return json({ ok: false, error: "Application storage is not configured." }, 500);

  const id = crypto.randomUUID();
  await env.DB.prepare(`INSERT INTO applications
    (id, roblox_username, discord_username, discord_id, role, experience, motivation, availability,
     application_type, timezone, activity_score, age_confirmed, answers, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`)
    .bind(id, application.robloxUsername, application.discordUsername, application.discordId,
      application.role, application.experience, application.motivation, application.availability,
      applicationType, application.timezone,
      Number.isInteger(application.activityScore) ? application.activityScore : null,
      application.ageConfirmed, application.answers, new Date().toISOString()).run();

  if (env.APPLICATION_WEBHOOK_URL) {
    const submittedAt = new Date().toISOString();
    let webhookSent = false;
    try {
      const webhookResponse = await fetch(env.APPLICATION_WEBHOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "The Farmers Oak Applications",
          embeds: [{
            title: `${application.role} application submitted`,
            color: applicationType === "management" ? 1761579 : 3556911,
            fields: [
              { name: "Roblox", value: application.robloxUsername.slice(0, 1024), inline: true },
              { name: "Discord", value: application.discordUsername.slice(0, 1024), inline: true },
              { name: "Discord ID", value: application.discordId || "Not supplied", inline: true },
              { name: "Timezone", value: application.timezone || "Not supplied", inline: true },
              { name: "Activity score", value: application.availability || "Not supplied", inline: true },
              { name: "Application ID", value: id, inline: false }
            ],
            footer: { text: "The Farmers Oak Staff Applications" },
            timestamp: submittedAt
          }]
        })
      });
      webhookSent = webhookResponse.ok;
      if (!webhookSent) {
        console.error("Application webhook failed", webhookResponse.status);
      }
    } catch (error) {
      console.error("Application webhook error", String(error));
    }
  }

  return json({ ok: true, id });
}

export async function onRequestGet({ env }) {
  if (!env.DB) return json({ ok: false, error: "Application storage is not configured." }, 500);
  return json({ ok: true, function: "running" });
}
