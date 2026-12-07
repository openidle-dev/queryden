import { describe, it, expect } from "vitest";
import { parseImport } from "./importParsers";

describe("importParsers — DataGrip driver-only sources", () => {
  it("assigns the MySQL default port when only the driver is present", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<data-sources>
  <data-source name="mysql-only">
    <driver>mysql</driver>
    <user-name>bob</user-name>
  </data-source>
</data-sources>`;
    const result = parseImport(xml);
    expect(result.source).toBe("DataGrip");
    expect(result.connections).toHaveLength(1);
    expect(result.connections[0].db_type).toBe("mysql");
    expect(result.connections[0].port).toBe(3306);
  });

  it("keeps URL-derived ports and types", () => {
    const xml = `<data-sources>
  <data-source name="pg">
    <database-url>jdbc:postgresql://db.example.com:5433/mydb</database-url>
    <user-name>alice</user-name>
    <driver>postgres</driver>
  </data-source>
</data-sources>`;
    const result = parseImport(xml);
    expect(result.connections[0].db_type).toBe("postgres");
    expect(result.connections[0].port).toBe(5433);
  });

  it("decodes XML entities in text values", () => {
    const xml = `<data-sources>
  <data-source name="ops &amp; db">
    <user-name>ops&amp;db</user-name>
    <driver>mysql</driver>
  </data-source>
</data-sources>`;
    const result = parseImport(xml);
    expect(result.connections[0].name).toBe("ops & db");
    expect(result.vaultCredentials[0].username).toBe("ops&db");
  });

  it("decodes each entity exactly once (no double-decode of numerics)", () => {
    // Regression: chained replaces decoded `&#38;lt;` (numeric `&` plus
    // literal `lt;`) to `&lt;` and then again to `<`. XML semantics keep it
    // as the five literal characters `&lt;` — anything else corrupts
    // imported names/credentials containing entity-like text.
    const xml = `<data-sources>
  <data-source name="a&#38;lt;b">
    <user-name>&#38;lt;admin&#38;gt;&#65;&#x42;</user-name>
    <driver>mysql</driver>
  </data-source>
</data-sources>`;
    const result = parseImport(xml);
    expect(result.connections[0].name).toBe("a&lt;b");
    expect(result.vaultCredentials[0].username).toBe("&lt;admin&gt;AB");
  });

  it("unwraps CDATA-wrapped JDBC URLs without entity decoding", () => {
    const xml = `<data-sources>
  <data-source name="cdata">
    <database-url><![CDATA[jdbc:mysql://db.internal:3306/shop?useSSL=false&serverTimezone=UTC]]></database-url>
    <user-name>root</user-name>
  </data-source>
</data-sources>`;
    const result = parseImport(xml);
    expect(result.connections[0].db_type).toBe("mysql");
    expect(result.connections[0].port).toBe(3306);
    expect(result.connections[0].database).toBe("shop");
  });
});

describe("importParsers — pgAdmin servers.json", () => {
  const pgAdminExport = JSON.stringify({
    Servers: {
      "1": {
        Name: "Aditivi",
        Group: "Servers",
        Host: "127.0.0.1",
        Port: 6077,
        MaintenanceDB: "postgres",
        Username: "keenan",
        DBRestrictionType: "databases",
        UseSSHTunnel: 0,
        TunnelPort: "22",
        TunnelAuthentication: 0,
        ConnectionParameters: { sslmode: "prefer", connect_timeout: 10 },
        Tags: [],
      },
      "2": {
        Name: "Behind bastion",
        Host: "10.0.0.5",
        Port: 5432,
        MaintenanceDB: "app",
        Username: "app",
        UseSSHTunnel: 1,
        TunnelHost: "bastion.example.com",
        TunnelPort: "2222",
        TunnelUsername: "ops",
        TunnelAuthentication: 1,
        TunnelIdentityFile: "/home/ops/.ssh/id_ed25519",
      },
    },
  });

  it("imports servers keyed by id, as pgAdmin writes them", () => {
    const result = parseImport(pgAdminExport);
    expect(result.source).toBe("pgAdmin");
    expect(result.connections).toHaveLength(2);
    expect(result.connections[0]).toMatchObject({
      name: "Aditivi",
      db_type: "postgres",
      host: "127.0.0.1",
      port: 6077,
      database: "postgres",
      is_vault: true,
    });
    expect(result.vaultCredentials[0]).toMatchObject({ username: "keenan", password: null });
    expect(result.connections[0].ssh_enabled).toBeFalsy();
  });

  it("keeps the SSH tunnel settings", () => {
    const tunnelled = parseImport(pgAdminExport).connections[1];
    expect(tunnelled).toMatchObject({
      database: "app",
      ssh_enabled: true,
      ssh_host: "bastion.example.com",
      ssh_port: 2222,
      ssh_username: "ops",
      ssh_key_path: "/home/ops/.ssh/id_ed25519",
    });
  });

  it("still accepts a list of servers", () => {
    const result = parseImport(JSON.stringify({ Servers: [{ Name: "Listed", Host: "h", Port: 5433, Username: "u" }] }));
    expect(result.connections[0]).toMatchObject({ name: "Listed", host: "h", port: 5433, database: "postgres" });
  });
});
