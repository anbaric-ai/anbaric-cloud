/* The name to greet someone by: the given name their identity provider
   supplied, or else the first word of their full name. A "name" that is
   really an email address (some sign-ins supply nothing better) gives none. */
const firstNameOf = (givenName? : string, name? : string) : string | undefined => {

    const given = givenName?.trim();
    if (given) return given;

    const full = name?.trim();
    if (! full || full.includes("@")) return undefined;

    return full.split(/\s+/)[0];
};

export { firstNameOf }
