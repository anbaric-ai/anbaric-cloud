import { useEffect, useState } from 'react'

/* Where this tenant's MCP server answers: the console's own address with
   /mcp/<tenant>, which is how the edge finds the tenant without a cookie.
   Undefined until the tenant is known. */
function useMcpUrl(): string | undefined {
  const [tenant, setTenant] = useState<string | undefined>(undefined)

  useEffect(() => {
    void fetch('/api/v2/whoami')
      .then(async (response) => {
        if (response.ok) setTenant(((await response.json()) as { tenant?: string }).tenant ?? 'local')
      })
      .catch(() => {})
  }, [])

  return tenant ? `${window.location.origin}/mcp/${tenant}` : undefined
}

export { useMcpUrl }
