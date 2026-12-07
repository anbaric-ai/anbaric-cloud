type ConsentPageInput = {
    clientName : string,
    redirectHost : string,
    tenant? : string,
    person : string,
    action : string,
    fields : Record<string, string>,
};

const escaped = (text : string) : string =>
    text.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);

/* The one question an agent's sign-in asks the person: may this client act
   as you here? A small served page rather than part of the console, since it
   is reached from an agent's browser hand-off and does nothing else. */
const consentPage = (input : ConsentPageInput) : string => {
    const hidden = Object.entries(input.fields)
        .filter(([name]) => name !== "decision")
        .map(([name, value]) => `<input type="hidden" name="${escaped(name)}" value="${escaped(value)}">`)
        .join("");
    const where = input.tenant ? ` on <strong>${escaped(input.tenant)}</strong>` : "";

    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect an agent to Anbaric</title>
<style>
body { margin: 0; font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #14131c; background: #ffffff; }
main { max-width: 28rem; margin: 12vh auto; padding: 0 1.5rem; }
h1 { font-size: 1.375rem; font-weight: 500; margin: 0 0 1rem; }
p { margin: 0 0 1rem; color: #383a4a; }
.note { font-size: 0.8125rem; color: #6b6e80; }
form { display: flex; gap: 0.75rem; margin-top: 1.5rem; }
button { font: inherit; padding: 0.5rem 1.125rem; border-radius: 0.5rem; border: 1px solid #d2d4dd; background: #ffffff; color: #14131c; cursor: pointer; }
button[value="allow"] { background: #14131c; color: #ffffff; border-color: #14131c; }
</style></head>
<body><main>
<h1>Connect ${escaped(input.clientName)}?</h1>
<p><strong>${escaped(input.clientName)}</strong> is asking to use Anbaric as <strong>${escaped(input.person)}</strong>${where}: to see and change your apps, jobs and secrets with the same permissions you have.</p>
<p class="note">It will send you back to ${escaped(input.redirectHost)}. Only allow this if you have just asked your AI agent to connect to Anbaric.</p>
<form method="post" action="${escaped(input.action)}">${hidden}
<button type="submit" name="decision" value="allow">Allow</button>
<button type="submit" name="decision" value="deny">Cancel</button>
</form>
</main></body></html>`;
};

export { consentPage };
export type { ConsentPageInput };
