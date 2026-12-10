import type { LanguageCode } from "../languages";
import { en } from "./en";
import { zhHans } from "./zh-Hans";
import { zhHant } from "./zh-Hant";
import { ja } from "./ja";
import { ko } from "./ko";
import { fr } from "./fr";
import { de } from "./de";
import { es } from "./es";
import { pt } from "./pt";
import { ru } from "./ru";
import { ar } from "./ar";
import { hi } from "./hi";
import { tr } from "./tr";
import { vi } from "./vi";
import { th } from "./th";
import { id } from "./id";
import { it } from "./it";
import { nl } from "./nl";
import type { ShellMessages } from "./types";

export const translations = {
  en: en,
  "zh-Hans": zhHans,
  "zh-Hant": zhHant,
  "ja": ja,
  "ko": ko,
  "fr": fr,
  "de": de,
  "es": es,
  "pt": pt,
  "ru": ru,
  "ar": ar,
  "hi": hi,
  "tr": tr,
  "vi": vi,
  "th": th,
  "id": id,
  "it": it,
  "nl": nl,
} satisfies Record<LanguageCode, ShellMessages>;

export type { ShellMessages } from "./types";
