# Dhamma.Gift — Pāli Canon MCP server

The Pāli Suttas and Vinaya, line by line with Russian and English translations, for any AI assistant.

- **6 editions compared word by word**: Mahāsaṅgīti, Siam Rath (Thailand), Buddha Jayanti (Sri Lanka),
  Chaṭṭha Saṅgāyana (Myanmar), the printed Mahāsaṅgīti of 2005 and PTS, with the differing words marked.
- **A term by the Suttas' own definition** (~600 terms): the Pali line that defines it and where it stands,
  plus the Digital Pali Dictionary.
- **Literal Pali search** with regular expressions (`kata.*dukkha` finds the canon's definitions).
- **Translations aligned with the Pali**, segment by segment (Ṭhānissaro Bhikkhu's English, Dhamma.Gift's Russian and others).
- **Uposatha days** by the real moon for any place.
- **Every answer links to the exact line** on dhamma.gift.

Free, no key, read-only. Streamable HTTP:

```
https://api.dhamma.gift/mcp
```

Tools: `search`, `get_text`, `compare_editions`, `compare_translations`, `dictionary`, `list_structure`, `uposatha`.

## Connect

- **Claude** (claude.ai, Desktop): Settings → Connectors → Add custom connector → paste the address.
- **Claude Code**: `claude mcp add --transport http dhamma-gift https://api.dhamma.gift/mcp`
- **ChatGPT** (developer mode), **Cursor**, **VS Code** and others: add a remote MCP server with the address above.
- Any client config:

```json
{ "mcpServers": { "dhamma-gift": { "type": "http", "url": "https://api.dhamma.gift/mcp" } } }
```

Full guide: https://dhamma.gift/docs/tech/mcp · Official MCP registry: `gift.dhamma/pali-canon`

## Registry entry (maintainers)

`server.json` is the entry of https://api.dhamma.gift/mcp in the official MCP registry
(https://registry.modelcontextprotocol.io, name `gift.dhamma/pali-canon`), published 2026-10-17.

To publish a new version: raise `version`, then from this folder
`mcp-publisher login dns --domain dhamma.gift --private-key <hex>` and `mcp-publisher publish`.
The key is /root/.secrets/mcp-registry-ed25519.pem on f3 (hex of the raw private key:
`openssl pkey -in … -outform DER | tail -c 32 | xxd -p -c 64`); its public half is the
`v=MCPv1; k=ed25519; p=…` TXT record on dhamma.gift in Cloudflare. mcp-publisher:
github.com/modelcontextprotocol/registry releases.
