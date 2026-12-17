const GROUP_ID = 972666931;

export async function onRequestGet() {
  try {
    const rolesResponse = await fetch(`https://groups.roblox.com/v1/groups/${GROUP_ID}/roles`);
    if (!rolesResponse.ok) throw new Error(`Roles returned ${rolesResponse.status}`);
    const rolesResult = await rolesResponse.json();
    const roles = (rolesResult.roles || []).filter(role => Number(role.rank) >= 180);
    const members = [];

    for (const role of roles) {
      let cursor = "";
      do {
        const params = new URLSearchParams({ limit: "100", sortOrder: "Asc" });
        if (cursor) params.set("cursor", cursor);

        const response = await fetch(`https://groups.roblox.com/v1/groups/${GROUP_ID}/roles/${role.id}/users?${params}`);
        if (!response.ok) throw new Error(`Members returned ${response.status}`);
        const page = await response.json();

        for (const member of page.data || []) {
          members.push({
            userId: member.userId,
            username: member.username,
            displayName: member.displayName || member.username,
            role: role.name,
            rank: role.rank,
            avatarUrl: `https://www.roblox.com/headshot-thumbnail/image?userId=${member.userId}&width=300&height=300&format=png`
          });
        }

        cursor = page.nextPageCursor || "";
      } while (cursor);
    }

    members.sort((a, b) => b.rank - a.rank || a.displayName.localeCompare(b.displayName));

    return new Response(JSON.stringify({ ok: true, groupId: GROUP_ID, members }), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=300, s-maxage=900"
      }
    });
  } catch (error) {
    return new Response(JSON.stringify({ ok: false, error: String(error.message || error) }), {
      status: 502,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
    });
  }
}
