import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PrismaClient, Prisma } from "@prisma/client";

function local(value) {
  const url = new URL(value);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.username, "clinic_test");
  assert.equal(url.protocol, "postgresql:");
  assert.equal(url.search, "");
  return url;
}

const source = local(process.env.TEST_DATABASE_URL);
const restored = local(process.env.RESTORE_DATABASE_URL);
assert.notEqual(source.host + source.pathname, restored.host + restored.pathname);

// Disposable fixtures only. Compare content without printing any record or digest.
async function snapshot(url) {
  const db = new PrismaClient({ datasourceUrl: url.href });
  try {
    const tables = {};
    for (const model of Prisma.dmmf.datamodel.models) {
      const key = model.name[0].toLowerCase() + model.name.slice(1);
      const rows = await db[key].findMany({ orderBy: { [model.fields.find(f => f.isId).name]: "asc" } });
      const data = JSON.stringify(rows, (_, val) => typeof val === "bigint" ? String(val) : val);
      tables[key] = createHash("sha256").update(data).digest("hex");
    }
    assert.ok(await db.specialist.count(), "Expected a seeded clinic database");
    const [sequence] = await db.$queryRaw`
      SELECT last_value, is_called FROM public."AppointmentHistory_id_seq"
    `;
    const latest = await db.appointmentHistory.aggregate({ _max: { id: true } });
    const nextId = sequence.last_value + (sequence.is_called ? 1n : 0n);
    assert.ok(nextId > (latest._max.id ?? 0n), "Appointment history sequence is behind existing records");
    return { tables, nextId };
  } finally {
    await db.$disconnect();
  }
}

const before = await snapshot(source);
const after = await snapshot(restored);
for (const name of Object.keys(before.tables)) {
  assert.ok(before.tables[name] === after.tables[name], "Restore mismatch in " + name);
}
assert.ok(before.nextId === after.nextId, "Restore mismatch in appointment history sequence");
console.log("Restore verified for", Object.keys(before.tables).length, "application tables and history sequence.");
