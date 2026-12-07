import {IncomingMessage} from "node:http";
import {Actor, SessionResolver} from "anbaric-tsapi";
import {SessionResolverFactory} from "../sessions/SessionResolverFactory.js";
import {sessionCookie} from "../sessions/sessionCookie.js";

type HumanNames = {

    name? : string,
    firstName? : string,

};

/* A person acting on a job. The name and first name are for display - a
   greeting, a byline - and are never recorded: serialized, a Human is its
   type, id and roles alone, so audits and jobs name people only by id. */
class Human implements Actor {

    readonly type = "HUMAN" as const;
    readonly id : string;
    readonly roles : Array<string>;
    readonly name? : string;
    readonly firstName? : string;

    constructor(id : string, roles : Array<string> | string, names : HumanNames = {}) {
        this.id = id;
        this.roles = typeof roles === "string" ? [roles] : roles;
        this.name = names.name;
        this.firstName = names.firstName;
    }

    /* Resolves the browser user behind a request to an app page into a Human,
       for auditing. Takes the platform session - either the anbaric_session
       token, or the incoming request to read the cookie from - and asks the
       platform to verify it (an app cannot: the signing secret is platform
       only). */
    static async fromSession(source : string | IncomingMessage,
                             resolver : SessionResolver = SessionResolverFactory.instance()) : Promise<Human> {

        const token = typeof source === "string" ? source : sessionCookie(source);
        const session = token ? await resolver.resolve(token) : undefined;
        if (! session) throw new Error("Could not resolve the session");
        return new Human(session.id, session.roles, { name: session.name, firstName: session.firstName });
    }

    toJSON() : Actor {
        return { type: this.type, id: this.id, roles: this.roles };
    }

}

export { Human }
export type { HumanNames }
