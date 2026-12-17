document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("application-form");
  const status = document.getElementById("application-status");
  if (!form) return;

  const trainee = document.getElementById("trainee-fields");
  const management = document.getElementById("management-fields");
  const setApplicationType = type => {
    const isManagement = type === "management";
    trainee.hidden = isManagement;
    management.hidden = !isManagement;
    form.querySelectorAll(".track-card").forEach(card => {
      card.classList.toggle("selected", card.querySelector("input").checked);
    });
    trainee.querySelectorAll("input, textarea").forEach(field => field.disabled = isManagement);
    management.querySelectorAll("input, textarea").forEach(field => field.disabled = !isManagement);
  };

  form.querySelectorAll('input[name="applicationType"]').forEach(radio => {
    radio.addEventListener("change", () => setApplicationType(radio.value));
  });
  setApplicationType(form.querySelector('input[name="applicationType"]:checked').value);
  form.querySelectorAll(".track-card").forEach(card => {
    card.classList.toggle("selected", card.querySelector("input").checked);
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    status.textContent = "Submitting application...";
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;

    try {
      const response = await fetch(form.action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(form)))
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Application could not be submitted.");

      form.reset();
      status.textContent = "Application submitted. Our management team will review it.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
});
