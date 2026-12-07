/* Where a tenant's MCP server answers: under the platform's public address,
   at /mcp/<tenant>, so the edge in front of every tenant can tell from the
   path alone which tenant an agent means - an agent sends no tenant cookie.
   A platform serving no named tenant (a local one) answers to any name, and
   its public address is worked out when asked, once it knows its own port. */
class McpAddress {

    constructor(private publicUrl : () => string, readonly tenant? : string) {}

    get base() : string {
        return `${this.publicUrl().replace(/\/$/, "")}/mcp/${this.tenant ?? "local"}`;
    }

    get resource() : string {
        return this.base;
    }

    // The path within the MCP address, or undefined when the path is not for this tenant.
    within(pathname : string) : string | undefined {
        const match = /^\/mcp\/([a-z0-9-]+)(\/.*)?$/.exec(pathname);
        if (! match || (this.tenant && match[1] !== this.tenant)) return undefined;
        return match[2] ?? "";
    }

}

export { McpAddress };
