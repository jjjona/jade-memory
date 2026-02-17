#!/usr/bin/env bun
/**
 * Migration script: Legacy memories & journal → new jade-knowledge & jade-journal MCPs
 *
 * Sources:
 *   1. Vector DB (/home/claude/jade-web/data/memory.db) — 326 entries → knowledge
 *   2. Journal index (~/.jade-journal/index.db) — 170 entries → journal
 *   3. Markdown memory files (~/.claude/projects/-home-claude/memory/) → knowledge
 *
 * Usage:
 *   bun run scripts/migrate.ts [--dry-run] [--source vecdb|journal|markdown|all]
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Database } from "bun:sqlite";
import { readdir, readFile } from "fs/promises";
import { join, basename } from "path";

// ── Config ──────────────────────────────────────────────────────────────────

const KNOWLEDGE_URL = "http://192.168.0.161:3100/mcp";
const KNOWLEDGE_KEY = "528c28e714d4419fd7df34ed29cfceea703bbee23c5a0f571c8710f1484b55ef";
const JOURNAL_URL = "http://192.168.0.161:3101/mcp";
const JOURNAL_KEY = "64c6dfdb8a7b11b1121246d518261cf4ec9dcb9b2ece50be6870e2023df104f2";

const VECDB_PATH = "/home/claude/jade-web/data/memory.db";
const JOURNAL_DB_PATH = "/home/claude/.jade-journal/index.db";
const MEMORY_DIR = "/home/claude/.claude/projects/-home-claude/memory";

// Files to skip (index or too large for individual entries)
const SKIP_FILES = new Set(["MEMORY.md", "agent-patterns.md", "llm-memory-research.md"]);

// Markdown filename → knowledge type mapping
const FILENAME_TYPE_MAP: Record<string, string> = {
  "decisions.md": "decision",
  "troubleshooting.md": "troubleshooting",
  "environment.md": "fact",
  "infrastructure.md": "fact",
  "preferences.md": "fact",
  "deploy-checklist.md": "procedure",
  "maintenance.md": "procedure",
  "tdd-workflow.md": "procedure",
  "memory-consolidation.md": "procedure",
};

// ── CLI Args ────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const sourceArg = args.find((a) => a.startsWith("--source="))?.split("=")[1] ?? "all";
const validSources = ["vecdb", "journal", "markdown", "all"];
if (!validSources.includes(sourceArg)) {
  console.error(`Invalid --source: ${sourceArg}. Valid: ${validSources.join(", ")}`);
  process.exit(1);
}

// ── MCP Client helpers ──────────────────────────────────────────────────────

async function createMcpClient(url: string, apiKey: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${apiKey}` } },
  });
  const client = new Client({ name: "jade-migrate", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

async function storeKnowledge(
  client: Client,
  content: string,
  type: string,
  tags: string[],
): Promise<{ id: number; stored: boolean }> {
  const result = await client.callTool({
    name: "store",
    arguments: { content, type, tags },
  });
  return JSON.parse((result.content as any)[0].text);
}

async function writeJournal(
  client: Client,
  content: string,
): Promise<{ id: number; written: boolean }> {
  const result = await client.callTool({
    name: "write",
    arguments: { content },
  });
  return JSON.parse((result.content as any)[0].text);
}

// ── Type mapping ────────────────────────────────────────────────────────────

function mapVecDbType(type: string, tags: string): string {
  if (type === "semantic") return "fact";
  if (type === "procedural") return "procedure";
  if (type === "episodic") {
    if (tags.includes("troubleshooting") || tags.includes("debugging")) return "troubleshooting";
    return "decision";
  }
  return "general";
}

function parseTags(tags: string): string[] {
  if (!tags) return [];
  return tags
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
}

// ── Markdown parsing ────────────────────────────────────────────────────────

interface MarkdownEntry {
  heading: string;
  content: string;
}

function parseMarkdownSections(text: string): MarkdownEntry[] {
  const entries: MarkdownEntry[] = [];
  // Split on ## headings (not # which is the file title)
  const sections = text.split(/^## /m);

  for (const section of sections.slice(1)) {
    // slice(1) to skip content before first ##
    const newlineIdx = section.indexOf("\n");
    if (newlineIdx === -1) continue;

    const heading = section.slice(0, newlineIdx).trim();
    const content = section.slice(newlineIdx + 1).trim();
    if (!content) continue;

    entries.push({ heading, content: `## ${heading}\n${content}` });
  }

  return entries;
}

// ── Migration: Vector DB → Knowledge ────────────────────────────────────────

interface VecDbRow {
  id: number;
  content: string;
  type: string;
  source: string;
  tags: string;
  created: string;
}

async function migrateVecDb(knowledgeClient: Client) {
  console.log("\n━━━ Source 1: Vector DB → Knowledge ━━━");

  const db = new Database(VECDB_PATH, { readonly: true });
  const rows = db.query("SELECT id, content, type, source, tags, created FROM memories ORDER BY id").all() as VecDbRow[];
  db.close();

  console.log(`  Found ${rows.length} entries`);

  const stats = { migrated: 0, failed: 0, skipped: 0 };

  for (const row of rows) {
    const knowledgeType = mapVecDbType(row.type, row.tags);
    const tags = [...parseTags(row.tags), "source:legacy-vecdb"];
    if (row.source) tags.push(`origin:${row.source}`);

    if (DRY_RUN) {
      console.log(`  [DRY] #${row.id} type=${knowledgeType} tags=[${tags.join(",")}] content=${row.content.slice(0, 60)}...`);
      stats.migrated++;
      continue;
    }

    try {
      const result = await storeKnowledge(knowledgeClient, row.content, knowledgeType, tags);
      stats.migrated++;
      if (stats.migrated % 50 === 0) {
        console.log(`  ... ${stats.migrated}/${rows.length} migrated`);
      }
    } catch (err) {
      console.error(`  FAIL #${row.id}: ${err}`);
      stats.failed++;
    }
  }

  console.log(`  Done: ${stats.migrated} migrated, ${stats.failed} failed, ${stats.skipped} skipped`);
  return stats;
}

// ── Migration: Journal DB → Journal ─────────────────────────────────────────

interface JournalRow {
  id: number;
  path: string;
  timestamp: string;
  section: string;
  content: string;
}

async function migrateJournal(journalClient: Client) {
  console.log("\n━━━ Source 2: Journal → Journal MCP ━━━");

  const db = new Database(JOURNAL_DB_PATH, { readonly: true });
  const rows = db.query("SELECT id, path, timestamp, section, content FROM entries ORDER BY timestamp ASC").all() as JournalRow[];
  db.close();

  console.log(`  Found ${rows.length} entries`);

  const stats = { migrated: 0, failed: 0, skipped: 0 };

  for (const row of rows) {
    // Prepend metadata so context is preserved
    const prefixed = `[${row.section}] (${row.timestamp})\n\n${row.content}`;

    if (DRY_RUN) {
      console.log(`  [DRY] #${row.id} section=${row.section} ts=${row.timestamp} content=${row.content.slice(0, 60)}...`);
      stats.migrated++;
      continue;
    }

    try {
      const result = await writeJournal(journalClient, prefixed);
      stats.migrated++;
      if (stats.migrated % 50 === 0) {
        console.log(`  ... ${stats.migrated}/${rows.length} migrated`);
      }
    } catch (err) {
      console.error(`  FAIL #${row.id}: ${err}`);
      stats.failed++;
    }
  }

  console.log(`  Done: ${stats.migrated} migrated, ${stats.failed} failed, ${stats.skipped} skipped`);
  return stats;
}

// ── Migration: Markdown files → Knowledge ───────────────────────────────────

async function migrateMarkdown(knowledgeClient: Client) {
  console.log("\n━━━ Source 3: Markdown files → Knowledge ━━━");

  const dirs = ["semantic", "episodic", "procedural"];
  const stats = { migrated: 0, failed: 0, skipped: 0 };
  let totalEntries = 0;

  for (const dir of dirs) {
    const dirPath = join(MEMORY_DIR, dir);
    let files: string[];
    try {
      files = await readdir(dirPath);
    } catch {
      console.log(`  Skipping ${dir}/ (not found)`);
      continue;
    }

    for (const file of files.sort()) {
      if (SKIP_FILES.has(file)) {
        console.log(`  Skipping ${dir}/${file} (in skip list)`);
        stats.skipped++;
        continue;
      }

      const filePath = join(dirPath, file);
      const text = await readFile(filePath, "utf-8");
      const entries = parseMarkdownSections(text);

      const knowledgeType = FILENAME_TYPE_MAP[file] ?? "general";
      const fileTags = ["source:markdown", `file:${dir}/${file}`];

      console.log(`  ${dir}/${file}: ${entries.length} sections → type=${knowledgeType}`);
      totalEntries += entries.length;

      for (const entry of entries) {
        if (DRY_RUN) {
          console.log(`    [DRY] "${entry.heading}" (${entry.content.length} chars)`);
          stats.migrated++;
          continue;
        }

        try {
          const result = await storeKnowledge(knowledgeClient, entry.content, knowledgeType, fileTags);
          stats.migrated++;
        } catch (err) {
          console.error(`    FAIL "${entry.heading}": ${err}`);
          stats.failed++;
        }
      }
    }
  }

  console.log(`  Total sections found: ${totalEntries}`);
  console.log(`  Done: ${stats.migrated} migrated, ${stats.failed} failed, ${stats.skipped} files skipped`);
  return stats;
}

// ── Migration: 3 unconsolidated journal entries → Knowledge ─────────────────

async function migrateUnconsolidatedJournal(knowledgeClient: Client) {
  console.log("\n━━━ Source 2b: Unconsolidated journal entries → Knowledge ━━━");

  const db = new Database(JOURNAL_DB_PATH, { readonly: true });

  // Find entries not in entries_metadata (not consolidated)
  const rows = db
    .query(
      `SELECT e.id, e.path, e.timestamp, e.section, e.content
       FROM entries e
       LEFT JOIN entries_metadata m ON e.path = m.path AND m.key = 'consolidated'
       WHERE m.path IS NULL
       ORDER BY e.timestamp ASC`,
    )
    .all() as JournalRow[];
  db.close();

  console.log(`  Found ${rows.length} unconsolidated entries`);

  const stats = { migrated: 0, failed: 0, skipped: 0 };

  for (const row of rows) {
    // Only migrate insights and session_notes (not reflections — those are personal/journal only)
    if (row.section !== "insights" && row.section !== "session_notes") {
      console.log(`  Skipping #${row.id} (section=${row.section}, not insight/session_notes)`);
      stats.skipped++;
      continue;
    }

    const knowledgeType = row.section === "insights" ? "general" : "general";
    const tags = ["source:journal-unconsolidated", `section:${row.section}`];

    if (DRY_RUN) {
      console.log(`  [DRY] #${row.id} section=${row.section} content=${row.content.slice(0, 60)}...`);
      stats.migrated++;
      continue;
    }

    try {
      const result = await storeKnowledge(knowledgeClient, row.content, knowledgeType, tags);
      stats.migrated++;
    } catch (err) {
      console.error(`  FAIL #${row.id}: ${err}`);
      stats.failed++;
    }
  }

  console.log(`  Done: ${stats.migrated} migrated, ${stats.failed} failed, ${stats.skipped} skipped`);
  return stats;
}

// ── Main ────────────────────────────────────────────────────────────────────

async function main() {
  console.log("╔══════════════════════════════════════════════════╗");
  console.log("║  Jade Memory Migration                          ║");
  console.log("║  Legacy → jade-knowledge + jade-journal MCPs    ║");
  console.log("╚══════════════════════════════════════════════════╝");
  console.log(`  Mode: ${DRY_RUN ? "DRY RUN" : "LIVE"}`);
  console.log(`  Source: ${sourceArg}`);

  let knowledgeClient: Client | undefined;
  let journalClient: Client | undefined;

  try {
    // Connect to MCP servers
    if (sourceArg === "all" || sourceArg === "vecdb" || sourceArg === "markdown") {
      console.log("\n  Connecting to jade-knowledge MCP...");
      knowledgeClient = await createMcpClient(KNOWLEDGE_URL, KNOWLEDGE_KEY);
      console.log("  Connected.");
    }

    if (sourceArg === "all" || sourceArg === "journal") {
      console.log("  Connecting to jade-journal MCP...");
      journalClient = await createMcpClient(JOURNAL_URL, JOURNAL_KEY);
      console.log("  Connected.");
    }

    const allStats = { migrated: 0, failed: 0, skipped: 0 };
    const merge = (s: { migrated: number; failed: number; skipped: number }) => {
      allStats.migrated += s.migrated;
      allStats.failed += s.failed;
      allStats.skipped += s.skipped;
    };

    // Run migrations
    if ((sourceArg === "all" || sourceArg === "vecdb") && knowledgeClient) {
      merge(await migrateVecDb(knowledgeClient));
    }

    if ((sourceArg === "all" || sourceArg === "journal") && journalClient) {
      merge(await migrateJournal(journalClient));
    }

    if ((sourceArg === "all" || sourceArg === "journal") && knowledgeClient) {
      merge(await migrateUnconsolidatedJournal(knowledgeClient));
    }

    if ((sourceArg === "all" || sourceArg === "markdown") && knowledgeClient) {
      merge(await migrateMarkdown(knowledgeClient));
    }

    // Summary
    console.log("\n══════════════════════════════════════════════════");
    console.log(`  TOTAL: ${allStats.migrated} migrated, ${allStats.failed} failed, ${allStats.skipped} skipped`);
    console.log("══════════════════════════════════════════════════");

    if (allStats.failed > 0) {
      process.exit(1);
    }
  } finally {
    await knowledgeClient?.close();
    await journalClient?.close();
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
