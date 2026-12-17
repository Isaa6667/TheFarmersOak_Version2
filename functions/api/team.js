const GROUP_ID = 972666931;

export async function onRequestGet({ env }) {
  const ids = new Set();

  for (const id of String(env.TEAM_USER_IDS || "").split(/[,\s]+/).filter(Boolean)) {
    ids.add(id);
  }

  if (env.DB) {
    try {
      const result = await env.DB.prepare(
        "SELECT roblox_user_id FROM staff WHERE active = 1"
      ).all();
      for (const row of result.results || []) ids.add(String(row.roblox_user_id));
    } catch {
      // The staff table may not exist before its migration is applied.
    }
  }

  if (!ids.size) {
    return new Response(JSON.stringify({ ok: true, configured: false, groupId: GROUP_ID, members: [] }), {
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
    });
  }

  const members = [];
  for (const userId of ids) {
    try {
      const [profileResponse, groupResponse] = await Promise.all([
        fetch("https://users.roblox.com/v1/users", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userIds: [Number(userId)], excludeBannedUsers: false })
        }),
        fetch(`https://groups.roblox.com/v2/users/${encodeURIComponent(userId)}/groups/roles`)
      ]);

      let profile = null;
      if (profileResponse.ok) {
        const profileData = await profileResponse.json();
        profile = (profileData.data || []).find(user => String(user.id) === userId) || null;
      }

      let role = null;
      let rank = 0;
      if (groupResponse.ok) {
        const groupsData = await groupResponse.json();
        const membership = (groupsData.data || []).find(item => String(item.group?.id) === String(GROUP_ID));
        if (membership?.role) {
          role = membership.role.name;
          rank = Number(membership.role.rank || 0);
        }
      }

      if (rank < 180) continue;
      const username = profile?.name || "";
      const displayName = profile?.displayName || username;
      members.push({
        userId,
        username,
        displayName,
        role: role || "Management",
        rank,
        avatarUrl: `https://www.roblox.com/headshot-thumbnail/image?userId=${encodeURIComponent(userId)}&width=300&height=300&format=png`
      });
    } catch {
      // One unavailable profile or membership lookup should not break the whole roster.
    }
  }

  members.sort((a, b) => b.rank - a.rank || a.displayName.localeCompare(b.displayName));
  return new Response(JSON.stringify({ ok: true, configured: true, groupId: GROUP_ID, members }), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=300, s-maxage=900"
    }
  });
}
