// Run: node --experimental-strip-types src/lib/validation.test.ts
import assert from "node:assert/strict";
import { emailError, emailSuggestion, passwordRules, passwordStrength } from "./validation.ts";

assert.equal(emailError(""), "Enter your email");
assert.match(emailError("abc") ?? "", /@/);
assert.ok(emailError("a@b"));
assert.equal(emailError("dev@company.io"), null);
assert.equal(emailSuggestion("jo@gmial.com"), "jo@gmail.com");
assert.equal(emailSuggestion("jo@hotmial.com"), "jo@hotmail.com");
assert.equal(emailSuggestion("jo@gmail.com"), null);
assert.equal(emailSuggestion("jo@mycompany.com"), null);
assert.deepEqual(passwordRules("abc12345", "x@y.com").map((r) => r.ok), [true, true, true]);
assert.deepEqual(passwordRules("jordan99", "jordan@y.com").map((r) => r.ok), [true, true, false]);
assert.equal(passwordRules("short1", "").every((r) => r.ok), false);
assert.equal(passwordStrength("Abcdefgh1234!"), 4);
console.log("validation.ts: all assertions passed");
