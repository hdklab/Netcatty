import test from "node:test";
import assert from "node:assert/strict";

import { enSyslogMessages } from "./en/syslog";
import { ruSyslogMessages } from "./ru/syslog";
import { esSyslogMessages } from "./es/syslog";
import { zhCnSyslogMessages } from "./zh-CN/syslog";
import { zhTwSyslogMessages } from "./zh-TW/syslog";
import { enCoreMessages } from "./en/core";
import { ruCoreMessages } from "./ru/core";
import { esCoreMessages } from "./es/core";
import { zhCNCoreMessages } from "./zh-CN/core";
import { zhTWCoreMessages } from "./zh-TW/core";

const locales = [
  ["en", enSyslogMessages, enCoreMessages],
  ["ru", ruSyslogMessages, ruCoreMessages],
  ["es", esSyslogMessages, esCoreMessages],
  ["zh-CN", zhCnSyslogMessages, zhCNCoreMessages],
  ["zh-TW", zhTwSyslogMessages, zhTWCoreMessages],
] as const;

const placeholders = (value: string) =>
  [...value.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1]).sort();

test("every locale defines every syslog key", () => {
  const expected = Object.keys(enSyslogMessages).sort();
  for (const [locale, messages] of locales) {
    const missing = expected.filter((key) => !Object.hasOwn(messages, key));
    const extra = Object.keys(messages).filter((key) => !Object.hasOwn(enSyslogMessages, key));
    assert.deepEqual(missing, [], `${locale} is missing syslog keys`);
    assert.deepEqual(extra, [], `${locale} defines syslog keys en does not`);
  }
});

test("every locale keeps the syslog placeholders", () => {
  for (const [locale, messages] of locales) {
    for (const [key, value] of Object.entries(enSyslogMessages)) {
      const translated = messages[key] ?? "";
      assert.deepEqual(
        placeholders(translated),
        placeholders(value),
        `${locale}: ${key} changed its placeholders`,
      );
    }
  }
});

test("the Vault sidebar labels the new section in every locale", () => {
  for (const [locale, , core] of locales) {
    const label = core["vault.nav.syslog"] ?? "";
    assert.ok(label.length > 1, `${locale}: vault.nav.syslog is missing`);
    assert.notEqual(label, core["vault.nav.logs"], `${locale}: syslog needs its own label`);
  }
});
