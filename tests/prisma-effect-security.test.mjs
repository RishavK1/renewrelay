import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

// Resolve from Prisma's config package: a safe root copy alone would not fix its
// pinned transitive dependency. Bound the child so an accidental downgrade cannot
// stall the test runner with the advisory's adversarial input.
test("Prisma's actual Effect validator handles adversarial template input without backtracking stalls", () => {
  const fromConfig = createRequire(import.meta.resolve("@prisma/config"));
  const schemaUrl = pathToFileURL(fromConfig.resolve("effect/Schema")).href;
  const source = `
    import assert from 'node:assert/strict';
    import * as Schema from ${JSON.stringify(schemaUrl)};
    const accepts = Schema.is(Schema.TemplateLiteral(Schema.String, ':', Schema.String, ':', Schema.String, 'X'));
    assert.equal(accepts('left:middle:rightX'), true);
    assert.equal(accepts('::X'), true);
    for (const length of [1000, 5000, 10000]) assert.equal(accepts(':'.repeat(length)), false);
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", source], { timeout: 5000, encoding: "utf8", maxBuffer: 8192 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});
