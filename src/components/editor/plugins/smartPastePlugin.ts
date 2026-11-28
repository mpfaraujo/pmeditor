// src/components/editor/plugins/smartPastePlugin.ts
// Smart Paste (Word/PDF/LaTeX -> questão) + upload automático de imagens do clipboard para sua API PHP.
//
// IMAGEM: aplica width em px como min(naturalWidth, maxWidthCm) (não trava em 8cm).
// - carrega a imagem pela URL retornada, lê naturalWidth
// - widthPx = min(naturalWidth, cmToPx(maxWidthCm))
// - se falhar o load, usa widthPx = cmToPx(maxWidthCm) como fallback

import { Plugin, PluginKey, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { Schema, Node as PMNode, Mark } from "prosemirror-model";

import { schema as appSchema } from "../schema";
import { parseYamlMeta } from "@/lib/yamlMeta";

export const smartPastePluginKey = new PluginKey("smartPastePlugin");

export type SmartPasteConfig = {
  uploadEndpoint: string;
  uploadToken: string;

  // Recomendado: false (mantém <img data:image/...> para capturar imagens do HTML)
  stripAllHtmlImages?: boolean;

  // default: 8cm como limite máximo para imagens inseridas automaticamente
  maxImageWidthCm?: number;

  // Callback para notificar quando YAML metadata for extraído do paste
  onYamlMetadata?: (meta: any) => void;
};

type ParsedQuestion = {
  statement: string;
  options?: Array<{ letter: string; text: string }>;
};

export type ParsedLatexQuestion = {
  statementLatex: string;
  options?: Array<{ letter: string; latex: string; correct?: boolean }>;
};

function getRuntimeSchema(view: EditorView): Schema {
  return (view?.state?.schema as Schema) ?? appSchema;
}

function ensureNode(schema: Schema, name: string) {
  const n = schema.nodes[name];
  if (!n) throw new Error(`[smartPaste] Node ausente no schema: "${name}"`);
  return n;
}

function cmToPx(cm: number) {
  return Math.round((cm / 2.54) * 96);
}

async function getImageNaturalWidth(url: string): Promise<number> {
  return await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth || 0);
    img.onerror = () => reject(new Error("image load failed"));
    img.src = url;
  });
}

function isProbablyWordHTML(html: string) {
  return /class=["']?Mso|mso-|<!--\s*\[if\s+g(te|l)\s+mso/i.test(html);
}

function normalizePastedText(input: string) {
  return (input ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\u00A0/g, " ")
    .replace(/[–—]/g, "-")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* ---------------- PDF text normalization (clipboard) ---------------- */

function looksLikePdfText(raw: string) {
  const s = raw ?? "";
  const nl = (s.match(/\n/g) || []).length;
  if (nl < 3) return false;
  // evita interferir em LaTeX fonte
  if (isProbablyLatexSource(s)) return false;
  return true;
}

function normalizePdfText(input: string) {
  let s = normalizePastedText(input);

  // Normaliza hífens alternativos (soft hyphen \u00AD, hífen não-quebrável \u2011)
  s = s.replace(/[\u00AD\u2011]/g, "-");

  // De-hifenização: "exem-\nplo" => "exemplo"
  // Cobre: letra minúscula/maiúscula/acentuada antes do hífem, qualquer letra depois
  // (só junta se a continuação começa com minúscula — indica quebra de palavra, não composto)
  s = s.replace(/([A-Za-zÀ-ÿ])-[ \t]*\n[ \t]*([a-zà-ÿ])/g, "$1$2");

  const lines = s.split("\n");

  const out: string[] = [];
  let cur = "";

  const isOptionStart = (line: string) => {
    const t = line.trim();
    if (/^\(?\s*[A-Ea-e]\s*\)?\s*[\)\.\-:]/.test(t)) return true;
    if (/^\(?\s*[A-Ea-e]\s*\)?$/.test(t)) return true;
    if (/^\(?\s*[A-Ea-e]\s*\)?\s+\S/.test(t)) return true;
    return false;
  };

  const endsHard = (t: string) => /[\.!\?;:,]$/.test(t);
  const startsNewPara = (t: string) => t.trim() === "";

  for (let i = 0; i < lines.length; i++) {
    const lineRaw = lines[i];
    const line = lineRaw.trimEnd();
    const t = line.trim();

    if (startsNewPara(t)) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      continue;
    }

    if (!cur) {
      cur = t;
      continue;
    }

    if (isOptionStart(t)) {
      out.push(cur.trim());
      cur = t;
      continue;
    }

    const prev = cur.trim();
    if (!endsHard(prev)) {
      cur = prev + " " + t;
    } else {
      out.push(prev);
      cur = t;
    }
  }

  if (cur.trim()) out.push(cur.trim());
  return out.join("\n");
}

/* ---------------- Word HTML cleaning ---------------- */

function protectLatexBlocks(rawHtml: string) {
  const stash: string[] = [];
  const token = (i: number) => `__PM_LATEX_BLOCK_${i}__`;

  let html = rawHtml.replace(/\$\$[\s\S]*?\$\$/g, (m) => {
    const i = stash.push(m) - 1;
    return token(i);
  });

  html = html.replace(/\$(?!\$)[\s\S]*?\$(?!\$)/g, (m) => {
    const i = stash.push(m) - 1;
    return token(i);
  });

  const restore = (cleaned: string) =>
    cleaned.replace(/__PM_LATEX_BLOCK_(\d+)__/g, (_, n) => stash[Number(n)] ?? _);

  return { html, restore };
}

export function cleanWordHTML(
  rawHtml: string,
  opts?: { stripAllHtmlImages?: boolean }
) {
  const { html: protectedHtml, restore } = protectLatexBlocks(rawHtml);
  let html = protectedHtml;

  html = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\s*\/?\s*o:p\s*>/gi, "")
    .replace(/<\s*\/?\s*w:[^>]*>/gi, "")
    .replace(/<\s*\/?\s*o:[^>]*>/gi, "")
    .replace(/<\s*\/?\s*v:[^>]*>/gi, "")
    .replace(/<\s*\/?\s*m:[^>]*>/gi, "");

  html = html
    .replace(/\sclass=(["'])?Mso[a-zA-Z0-9]+(\1)?/g, "")
    .replace(/\sstyle=(["'])[\s\S]*?\1/g, "")
    .replace(
      /\s(lang|x:|xmlns(:\w+)?|xml:|v:|o:|w:)[^=]*=(["'])[\s\S]*?\3/gi,
      ""
    );

  if (opts?.stripAllHtmlImages ?? false) {
    html = html.replace(/<img\b[^>]*>/gi, "");
  } else {
    html = html.replace(
      /<img\b[^>]*\bsrc=(["'])file:\/\/[^"']*\1[^>]*>/gi,
      ""
    );
  }

  html = html.replace(/\u00A0/g, " ").replace(/\s+\n/g, "\n");
  return restore(html);
}

function htmlToPlainText(html: string) {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .trim();
}

function looksLikeQuestionHeader(text: string) {
  const t = normalizePastedText(text);
  return (
    /^\s*\d{1,4}[\)\.\-:]+\s+\S/.test(t) ||
    /^\s*quest(?:a|ã)o\s*\d{1,4}/i.test(t) ||
    /^\s*q\s*[\.\-]?\s*\d{1,4}/i.test(t)
  );
}

function stripQuestionHeaderFromLine(s: string) {
  return s
    .replace(/^\s*quest(?:a|ã)o\s*\d{1,4}[\)\.\-:]*/i, "")
    .replace(/^\s*q\s*[\.\-]?\s*\d{1,4}[\)\.\-:]*/i, "")
    .replace(/^\s*\d{1,4}[\)\.\-:]*/, "")
    .trim();
}

function matchOptionLineClassic(line: string) {
  const t = line.trim();

  let m = t.match(/^\(?\s*([A-Ea-e])\s*\)?\s*[\)\.\-:]\s*(.+)$/);
  if (m) return { letter: m[1].toUpperCase(), text: (m[2] ?? "").trim() };

  m = t.match(/^\(?\s*([A-Ea-e])\s*\)?\s{2,}(.+)$/);
  if (m) return { letter: m[1].toUpperCase(), text: (m[2] ?? "").trim() };

  return null;
}

function splitInlineOptionsInLineClassic(line: string) {
  const t = line.trim();
  const re = /\(?\s*([A-Ea-e])\s*\)?\s*[\)\.\-:]\s*/g;
  const hits: Array<{ letter: string; start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    hits.push({ letter: m[1].toUpperCase(), start: m.index, end: re.lastIndex });
  }
  if (hits.length < 2) return null;

  const out: Array<{ letter: string; text: string }> = [];
  for (let i = 0; i < hits.length; i++) {
    const cur = hits[i];
    const next = hits[i + 1];
    const text = t.slice(cur.end, next ? next.start : t.length).trim();
    if (text) out.push({ letter: cur.letter, text });
  }
  return out.length ? out : null;
}

/* ---------------- ENEM options (no marker) ---------------- */

function isSoloLetter(line: string) {
  return /^\(?\s*([A-Ea-e])\s*\)?$/.test(line.trim());
}

function getSoloLetter(line: string) {
  const m = line.trim().match(/^\(?\s*([A-Ea-e])\s*\)?$/);
  return m ? m[1].toUpperCase() : null;
}

function parseLetterPlusTextLoose(line: string) {
  // aceita 1+ espaços: "A 4." / "A texto..."
  const m = line
    .trim()
    .match(/^\(?\s*([A-Ea-e])\s*\)?\s+([\s\S]+)$/);
  if (!m) return null;
  return { letter: m[1].toUpperCase(), text: (m[2] ?? "").trim() };
}

function splitInlineOptionsNoMarker(line: string) {
  const t = line.trim();
  const re = /\b([A-Ea-e])\s+(?=\S)/g;
  const hits: Array<{ letter: string; start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    hits.push({ letter: m[1].toUpperCase(), start: m.index, end: re.lastIndex });
  }
  if (hits.length < 3) return null;

  const letters = hits.map((h) => h.letter);
  if (letters[0] !== "A") return null;
  if (!letters.includes("B") || !letters.includes("C")) return null;

  const out: Array<{ letter: string; text: string }> = [];
  for (let i = 0; i < hits.length; i++) {
    const cur = hits[i];
    const next = hits[i + 1];
    const text = t.slice(cur.end, next ? next.start : t.length).trim();
    if (text) out.push({ letter: cur.letter, text });
  }

  const idxA = out.findIndex((o) => o.letter === "A");
  const idxB = out.findIndex((o) => o.letter === "B");
  const idxC = out.findIndex((o) => o.letter === "C");
  if (idxA !== 0 || idxB === -1 || idxC === -1) return null;
  if (!(idxA < idxB && idxB < idxC)) return null;

  return out.length ? out : null;
}

function tryParseEnemOptions(lines: string[], startIndex: number) {
  const expected = ["A", "B", "C", "D", "E"] as const;

  let i = startIndex;
  const out: Array<{ letter: string; text: string }> = [];

  for (let k = 0; k < expected.length && i < lines.length; k++) {
    const exp = expected[k];

    const line = lines[i].trim();

    let letter: string | null = null;
    let text = "";

    const solo = getSoloLetter(line);
    const lp = parseLetterPlusTextLoose(line);

    if (solo) {
      letter = solo;
      i++;
      const buf: string[] = [];
      while (i < lines.length) {
        const next = lines[i].trim();

        if (isSoloLetter(next)) break;
        if (parseLetterPlusTextLoose(next)) break;
        if (matchOptionLineClassic(next)) break;
        const multiClassic = splitInlineOptionsInLineClassic(next);
        if (multiClassic) break;

        buf.push(next);
        i++;
      }
      text = buf.join(" ").trim();
    } else if (lp) {
      letter = lp.letter;
      text = lp.text;
      i++;

      const buf: string[] = [];
      while (i < lines.length) {
        const next = lines[i].trim();

        if (isSoloLetter(next)) break;
        if (parseLetterPlusTextLoose(next)) break;
        if (matchOptionLineClassic(next)) break;
        const multiClassic = splitInlineOptionsInLineClassic(next);
        if (multiClassic) break;

        buf.push(next);
        i++;
      }
      if (buf.length) text = (text + " " + buf.join(" ")).trim();
    } else {
      break;
    }

    if (letter !== exp) break;
    out.push({ letter, text });
  }

  const idxA = out.findIndex((o) => o.letter === "A");
  const idxB = out.findIndex((o) => o.letter === "B");
  const idxC = out.findIndex((o) => o.letter === "C");
  if (idxA !== 0 || idxB === -1 || idxC === -1) return null;
  if (!(idxA < idxB && idxB < idxC)) return null;
  if (out.length < 3) return null;

  return { options: out, nextIndex: i };
}

export function parseQuestionFromText(input: string): ParsedQuestion | null {
  const raw = normalizePastedText(input);
  if (!raw) return null;

  const linesAll = raw.split("\n").map((l) => l.trim());
  const lines = linesAll.filter(Boolean);
  if (!lines.length) return null;

  // 1) primeiro, tenta achar o começo das alternativas por sequência A,B,C
  //    (evita falso-positivo em "A montanha..." porque exige A->B->C)
  let optionsStart: number | null = null;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    const isAStart =
      t === "A" ||
      t === "(A)" ||
      /^\(?\s*A\s*\)?\s+\S/.test(t) || // "A 4." / "A texto"
      /^\(?\s*A\s*\)?$/.test(t);

    if (!isAStart) continue;

    const parsed = tryParseEnemOptions(lines, i);
    if (parsed) {
      optionsStart = i;
      break;
    }
  }

  // 2) se achou bloco ENEM, statement = tudo antes; options = do bloco
  if (optionsStart !== null) {
    const stmtLines = lines.slice(0, optionsStart);

    const firstStmt =
      stmtLines.length && looksLikeQuestionHeader(stmtLines[0])
        ? stripQuestionHeaderFromLine(stmtLines[0])
        : stmtLines[0] ?? "";

    const stmt: string[] = [];
    if (firstStmt) stmt.push(firstStmt);
    for (let i = 1; i < stmtLines.length; i++) stmt.push(stmtLines[i]);

    const parsed = tryParseEnemOptions(lines, optionsStart);
    if (parsed) {
      return {
        statement: stmt.join("\n").trim(),
        options: parsed.options,
      };
    }
    // se por algum motivo falhar aqui, cai pro fluxo antigo abaixo
  }

  // 3) fallback: fluxo antigo (Word clássico com A) / A. / A - / A: / inline etc)
  const stmt: string[] = [];
  const options: Array<{ letter: string; text: string }> = [];

  const first = looksLikeQuestionHeader(lines[0])
    ? stripQuestionHeaderFromLine(lines[0])
    : lines[0];

  if (first) stmt.push(first);

  for (let i = 1; i < lines.length; i++) {
    const multiClassic = splitInlineOptionsInLineClassic(lines[i]);
    if (multiClassic) {
      options.push(...multiClassic);
      continue;
    }

    const optClassic = matchOptionLineClassic(lines[i]);
    if (optClassic) {
      options.push(optClassic);
      continue;
    }

    const multiNoMarker = splitInlineOptionsNoMarker(lines[i]);
    if (multiNoMarker) {
      options.push(...multiNoMarker);
      continue;
    }

    if (options.length) {
      options[options.length - 1].text =
        (options[options.length - 1].text + " " + lines[i]).trim();
    } else {
      stmt.push(lines[i]);
    }
  }

  if (!stmt.length && options.length < 2) return null;
  return {
    statement: stmt.join("\n"),
    options: options.length ? options : undefined,
  };
}


function stripLatexComments(src: string) {
  const lines = (src ?? "").replace(/\r\n/g, "\n").split("\n");
  return lines
    .map((line) => {
      let out = "";
      let escaped = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (escaped) {
          out += ch;
          escaped = false;
          continue;
        }
        if (ch === "\\") {
          out += ch;
          escaped = true;
          continue;
        }
        if (ch === "%") {
          // % é comentário só quando precedido apenas por espaço (ou início de linha).
          // "56%", "20% das", "\( x % 2 \)" → % literal.
          const prevNonSpace = out.trimEnd();
          const isComment = prevNonSpace.length === 0;
          if (isComment) break;
          out += ch;
          continue;
        }
        out += ch;
      }
      return out;
    })
    .join("\n");
}

function replaceLatexTableEnvsWithPlaceholder(src: string) {
  let s = src;
  s = s.replace(
    /\\begin\{table\*?\}[\s\S]*?\\end\{table\*?\}/g,
    "\n\n[[TAB_PENDENTE]]\n\n"
  );
  s = s.replace(
    /\\begin\{tabular\*?\}[\s\S]*?\\end\{tabular\*?\}/g,
    "\n\n[[TAB_PENDENTE]]\n\n"
  );
  return s;
}

function replaceIncludeGraphicsWithPlaceholder(src: string) {
  return src.replace(
    /\\includegraphics(?:\[[^\]]*\])?\{([^}]*)\}/g,
    (_, p1) => {
      const name = String(p1 ?? "").trim();
      return `[[IMG_PENDENTE${name ? `: ${name}` : ""}]]`;
    }
  );
}

function stripLatexQuestionCommand(stmt: string) {
  return stmt
    .replace(/\\begin\{questions\}/g, "")
    .replace(/\\end\{questions\}/g, "")
    .replace(/\\question\s*(\[(?!\[)[^\]]*\])?\s*/g, "")
    .trim();
}

export function parseQuestionFromLatexText(input: string): ParsedLatexQuestion | null {
  let src = input ?? "";
  src = stripLatexComments(src);
  src = src.replace(/\r\n/g, "\n");
  src = replaceLatexTableEnvsWithPlaceholder(src);
  src = replaceIncludeGraphicsWithPlaceholder(src);

  const mBegin = src.match(/\\begin\{(choices|oneparchoices)\}/);

  // Sem choices → questão discursiva (só enunciado)
  if (!mBegin) {
    const stmtPart = stripLatexQuestionCommand(src.trim());
    if (!stmtPart) return null;
    return { statementLatex: stmtPart };
  }

  const env = mBegin[1];
  const beginIdx = mBegin.index ?? 0;
  const beginLen = mBegin[0].length;

  const endRe = new RegExp(`\\\\end\\{${env}\\}`);
  const mEnd = endRe.exec(src.slice(beginIdx + beginLen));
  if (!mEnd) return null;

  const stmtPart = stripLatexQuestionCommand(src.slice(0, beginIdx).trim());
  const choicesPart = src
    .slice(beginIdx + beginLen, beginIdx + beginLen + mEnd.index)
    .trim();

  const options: Array<{ letter: string; latex: string; correct?: boolean }> = [];

  const reChoice = /\\(CorrectChoice|correctchoice|choice)\b/g;
  const hits: Array<{
    kind: "CorrectChoice" | "correctchoice" | "choice";
    idx: number;
    end: number;
  }> = [];
  let mm: RegExpExecArray | null;
  while ((mm = reChoice.exec(choicesPart))) {
    hits.push({
      kind: (mm[1] as any) ?? "choice",
      idx: mm.index,
      end: reChoice.lastIndex,
    });
  }
  if (!hits.length) return null;

  const letterFor = (i: number) => {
    const code = "A".charCodeAt(0) + i;
    return String.fromCharCode(code);
  };

  for (let i = 0; i < hits.length; i++) {
    const cur = hits[i];
    const next = hits[i + 1];
    const body = choicesPart
      .slice(cur.end, next ? next.idx : choicesPart.length)
      .replace(/\n/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    options.push({
      letter: letterFor(i),
      latex: body || "",
      correct: cur.kind === "CorrectChoice" || cur.kind === "correctchoice",
    });
  }

  return {
    statementLatex: stmtPart,
    options: options.length ? options : undefined,
  };
}

/* ---------------- LaTeX -> ProseMirror blocks ---------------- */

function getMark(schema: Schema, name: string): Mark | null {
  const m = schema.marks?.[name];
  return m ? m.create() : null;
}

function skipSpaces(s: string, i: number) {
  let j = i;
  while (j < s.length && /\s/.test(s[j])) j++;
  return j;
}

function isCurrency$(s: string, idx: number) {
  // R$ ou R\$ (real brasileiro) — $ não é delimitador math
  if (idx > 0 && s[idx - 1] === "R") return true;
  if (idx > 1 && s[idx - 2] === "R" && s[idx - 1] === "\\") return true;
  return false;
}

function findNextLatexTokenIndex(s: string, from: number) {
  const tokens = [
    "$$",
    "\\[",
    "\\(",
    "$",
    "\\textbf",
    "\\textit",
    "\\textsuperscript",
    "\\textsubscript",
    "\\emph",
    "\\underline",
    "\\ce",
    "\\label",
    "\\ref",
    "[[",
  ];
  let best = -1;
  for (const t of tokens) {
    let searchFrom = from;
    while (true) {
      const idx = s.indexOf(t, searchFrom);
      if (idx === -1) break;
      // Pula $ de moeda (R$)
      if (t === "$" && !t.startsWith("$$") && isCurrency$(s, idx)) {
        searchFrom = idx + 1;
        continue;
      }
      if (best === -1 || idx < best) best = idx;
      break;
    }
  }
  return best;
}

/** Normaliza % não escapado para \% dentro de conteúdo de fórmula (KaTeX trata % como comentário) */
function sanitizeMathLatex(latex: string): string {
  return latex.replace(/(?<!\\)%/g, "\\%");
}

/** Remove escapes LaTeX comuns do texto (após parse) */
function unescapeLatex(text: string): string {
  return text
    .replace(/R\\\$/g, "R$")
    .replace(/\\%/g, "%")
    .replace(/\\_/g, "_")
    .replace(/\\&/g, "&");
}

function parseInlineLatex(
  schema: Schema,
  input: string,
  active: Mark[] = []
): PMNode[] {
  const mathInline = ensureNode(schema, "math_inline");
  const strong = getMark(schema, "strong");
  const em = getMark(schema, "em");
  const underline = getMark(schema, "underline");
  const superscript = getMark(schema, "superscript");
  const subscript = getMark(schema, "subscript");

  const textNode = (s: string, marks: Mark[]) => {
    if (!s) return null;
    // Remove escapes LaTeX antes de criar o text node
    const unescaped = unescapeLatex(s);
    return schema.text(unescaped, marks.length ? marks : undefined);
  };

  const nodes: PMNode[] = [];
  let i = 0;
  const s = input ?? "";

  const pushText = (t: string, marks: Mark[]) => {
    const n = textNode(t, marks);
    if (n) nodes.push(n);
  };

  const readBraced = (start: number) => {
    if (s[start] !== "{") return null;
    let depth = 0;
    for (let j = start; j < s.length; j++) {
      const ch = s[j];
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) return { content: s.slice(start + 1, j), end: j + 1 };
      }
    }
    return null;
  };

  const readUntil = (start: number, endToken: string) => {
    const idx = s.indexOf(endToken, start);
    if (idx === -1) return null;
    return { content: s.slice(start, idx), end: idx + endToken.length };
  };

  while (i < s.length) {
    if (s.startsWith("$$", i) && !isCurrency$(s, i)) {
      const r = readUntil(i + 2, "$$");
      if (r) {
        nodes.push(mathInline.create({ latex: sanitizeMathLatex(r.content.trim()) }));
        i = r.end;
        continue;
      }
    }

    if (s.startsWith("\\[", i)) {
      const r = readUntil(i + 2, "\\]");
      if (r) {
        nodes.push(mathInline.create({ latex: sanitizeMathLatex(r.content.trim()) }));
        i = r.end;
        continue;
      }
    }

    if (s.startsWith("\\(", i)) {
      const r = readUntil(i + 2, "\\)");
      if (r) {
        nodes.push(mathInline.create({ latex: sanitizeMathLatex(r.content.trim()) }));
        i = r.end;
        continue;
      }
    }

    if (s[i] === "$" && !isCurrency$(s, i)) {
      const r = readUntil(i + 1, "$");
      if (r) {
        nodes.push(mathInline.create({ latex: sanitizeMathLatex(r.content.trim()) }));
        i = r.end;
        continue;
      }
    }

    if (s.startsWith("\\textbf", i)) {
      const j = i + "\\textbf".length;
      const br = readBraced(skipSpaces(s, j));
      if (br && strong) {
        nodes.push(...parseInlineLatex(schema, br.content, [...active, strong]));
        i = br.end;
        continue;
      }
    }

    if (s.startsWith("\\textit", i)) {
      const j = i + "\\textit".length;
      const br = readBraced(skipSpaces(s, j));
      if (br && em) {
        nodes.push(...parseInlineLatex(schema, br.content, [...active, em]));
        i = br.end;
        continue;
      }
    }

    if (s.startsWith("\\emph", i)) {
      const j = i + "\\emph".length;
      const br = readBraced(skipSpaces(s, j));
      if (br && em) {
        nodes.push(...parseInlineLatex(schema, br.content, [...active, em]));
        i = br.end;
        continue;
      }
    }

    if (s.startsWith("\\underline", i)) {
      const j = i + "\\underline".length;
      const br = readBraced(skipSpaces(s, j));
      if (br && underline) {
        nodes.push(
          ...parseInlineLatex(schema, br.content, [...active, underline])
        );
        i = br.end;
        continue;
      }
    }

    if (s.startsWith("\\textsuperscript", i)) {
      const j = i + "\\textsuperscript".length;
      const br = readBraced(skipSpaces(s, j));
      if (br && superscript) {
        nodes.push(...parseInlineLatex(schema, br.content, [...active, superscript]));
        i = br.end;
        continue;
      }
    }

    if (s.startsWith("\\textsubscript", i)) {
      const j = i + "\\textsubscript".length;
      const br = readBraced(skipSpaces(s, j));
      if (br && subscript) {
        nodes.push(...parseInlineLatex(schema, br.content, [...active, subscript]));
        i = br.end;
        continue;
      }
    }

    // \ce{...} — notação química (mhchem) → math_inline
    if (s.startsWith("\\ce{", i) || s.startsWith("\\ce {", i)) {
      const braceStart = s.indexOf("{", i + 3);
      const br = readBraced(braceStart);
      if (br) {
        nodes.push(mathInline.create({ latex: `\\ce{${br.content}}` }));
        i = br.end;
        continue;
      }
    }

    // \ref{id} → line_ref node
    if (s.startsWith("\\ref", i) && s[i + 4] === "{") {
      const br = readBraced(i + 4);
      if (br) {
        const lineRef = schema.nodes["line_ref"];
        if (lineRef) {
          nodes.push(lineRef.create({ anchorId: br.content.trim() }));
          i = br.end;
          continue;
        }
      }
    }

    // \label{id}{texto} → text_anchor mark no texto
    // \label{id} sem segundo arg → texto vazio com mark (marcador zero-width)
    if (s.startsWith("\\label", i) && s[i + 6] === "{") {
      const brId = readBraced(i + 6);
      if (brId) {
        const anchorId = brId.content.trim();
        const textAnchorMark = schema.marks["text_anchor"];
        if (textAnchorMark && anchorId) {
          // Verifica se há segundo argumento {texto}
          const afterId = skipSpaces(s, brId.end);
          if (s[afterId] === "{") {
            const brText = readBraced(afterId);
            if (brText) {
              const mark = textAnchorMark.create({ id: anchorId });
              nodes.push(...parseInlineLatex(schema, brText.content, [...active, mark]));
              i = brText.end;
              continue;
            }
          }
          // Sem segundo arg: insere como nó de âncora zero-width (texto vazio com mark)
          // Melhor que nada — o usuário pode ajustar no editor
          i = brId.end;
          continue;
        }
      }
    }

    if (s.startsWith("[[", i)) {
      const end = s.indexOf("]]", i + 2);
      if (end !== -1) {
        pushText(s.slice(i, end + 2), active);
        i = end + 2;
        continue;
      }
    }

    const next = findNextLatexTokenIndex(s, i);
    if (next === i) {
      // Token sem par (ex: $ sozinho) — trata como texto literal e avança
      pushText(s[i], active);
      i++;
      continue;
    }
    const chunk = next === -1 ? s.slice(i) : s.slice(i, next);
    pushText(chunk, active);
    i = next === -1 ? s.length : next;
  }

  return nodes;
}

type SpecialBlockKind =
  | "enumerate" | "itemize"
  | "assertiveitems" | "romanitems" | "alphaitems"
  | "poem" | "databox" | "codeblock" | "credits" | "title"
  | "align-center" | "align-right" | "align-left";

function findNextSpecialBlock(src: string, from: number): { idx: number; kind: SpecialBlockKind } | null {
  const candidates: Array<{ search: string; kind: SpecialBlockKind }> = [
    { search: "\\begin{enumerate}", kind: "enumerate" },
    { search: "\\begin{itemize}", kind: "itemize" },
    { search: "\\begin{assertiveitems}", kind: "assertiveitems" },
    { search: "\\begin{romanitems}", kind: "romanitems" },
    { search: "\\begin{alphaitems}", kind: "alphaitems" },
    { search: "\\begin{poem}", kind: "poem" },
    { search: "\\begin{databox}", kind: "databox" },
    { search: "\\begin{codeblock}", kind: "codeblock" },
    { search: "\\credits{", kind: "credits" },
    { search: "\\title{", kind: "title" },
    { search: "\\begin{center}", kind: "align-center" },
    { search: "\\begin{flushright}", kind: "align-right" },
    { search: "\\begin{flushleft}", kind: "align-left" },
  ];
  let best: { idx: number; kind: SpecialBlockKind } | null = null;
  for (const { search, kind } of candidates) {
    const idx = src.indexOf(search, from);
    if (idx !== -1 && (best === null || idx < best.idx)) {
      best = { idx, kind };
    }
  }
  return best;
}

/** Lê um argumento entre chaves a partir de `from`, pulando espaços iniciais */
function readBracedArgAt(src: string, from: number): { content: string; end: number } | null {
  let i = from;
  while (i < src.length && /\s/.test(src[i])) i++;
  if (src[i] !== "{") return null;
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}") {
      depth--;
      if (depth === 0) return { content: src.slice(i + 1, j), end: j + 1 };
    }
  }
  return null;
}

/** Mantido para compat. interna — delega para findNextSpecialBlock */
function findNextListBegin(src: string, from: number) {
  const a = src.indexOf("\\begin{enumerate}", from);
  const b = src.indexOf("\\begin{itemize}", from);
  if (a === -1 && b === -1) return null;
  if (a === -1) return { idx: b, env: "itemize" as const };
  if (b === -1) return { idx: a, env: "enumerate" as const };
  return a < b
    ? { idx: a, env: "enumerate" as const }
    : { idx: b, env: "itemize" as const };
}

export function buildBlocksFromLatex(schema: Schema, rawLatex: string): PMNode[] {
  const paragraph = ensureNode(schema, "paragraph");

  const src = normalizePastedText(rawLatex ?? "");
  if (!src) return [paragraph.create()];

  const blocks: PMNode[] = [];

  const pushTextAsParagraphs = (chunk: string) => {
    const parts = chunk
      .replace(/\\par\b/g, "\n\n")
      .split(/\n\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const p of parts) {
      // Fórmula de destaque sozinha no parágrafo (\[ … \] ou $$ … $$): centralizada e em
      // tamanho de exibição (fração cheia), como no original impresso.
      const display = p.match(/^\\\[([\s\S]+)\\\]$/) ?? p.match(/^\$\$([\s\S]+)\$\$$/);
      if (display && !/\\\]|\$\$/.test(display[1]) && schema.nodes.math_inline) {
        const latex = sanitizeMathLatex(display[1].trim());
        const node = schema.nodes.math_inline.create({ latex: /^\\displaystyle\b/.test(latex) ? latex : `\\displaystyle ${latex}` });
        blocks.push(paragraph.create({ textAlign: "center" }, [node]));
        continue;
      }
      blocks.push(paragraph.create(null, parseInlineLatex(schema, p)));
    }
  };

  const listNodeFor = (kind: SpecialBlockKind) => {
    switch (kind) {
      case "enumerate":      return schema.nodes["ordered_list"];
      case "itemize":        return schema.nodes["bullet_list"];
      case "assertiveitems": return schema.nodes["assertive_list"];
      case "romanitems":     return schema.nodes["roman_list"];
      case "alphaitems":     return schema.nodes["alpha_list"];
      default: return null;
    }
  };

  const isListKind = (kind: SpecialBlockKind) =>
    ["enumerate", "itemize", "assertiveitems", "romanitems", "alphaitems"].includes(kind);

  const envNameFor = (kind: SpecialBlockKind) => {
    switch (kind) {
      case "enumerate":      return "enumerate";
      case "itemize":        return "itemize";
      case "assertiveitems": return "assertiveitems";
      case "romanitems":     return "romanitems";
      case "alphaitems":     return "alphaitems";
      case "poem":           return "poem";
      case "databox":        return "databox";
      case "codeblock":      return "codeblock";
      default: return null;
    }
  };

  let i = 0;
  while (i < src.length) {
    const next = findNextSpecialBlock(src, i);
    if (!next) {
      pushTextAsParagraphs(src.slice(i));
      break;
    }

    if (next.idx > i) pushTextAsParagraphs(src.slice(i, next.idx));

    const { idx: beginIdx, kind } = next;

    // ── \credits{...} ──────────────────────────────────────────────────────
    if (kind === "credits") {
      const creditsType = schema.nodes["credits"];
      const argStart = beginIdx + "\\credits".length;
      const arg = readBracedArgAt(src, argStart);
      if (!arg || !creditsType) {
        i = beginIdx + 9; // skip past "\credits{"
        continue;
      }
      const inlines = parseInlineLatex(schema, arg.content.trim());
      blocks.push(creditsType.create(null, inlines.length ? inlines : []));
      i = arg.end;
      continue;
    }

    // ── \title{...} ────────────────────────────────────────────────────────
    if (kind === "title") {
      const titleType = schema.nodes["title"];
      const argStart = beginIdx + "\\title".length;
      const arg = readBracedArgAt(src, argStart);
      if (!arg || !titleType) {
        i = beginIdx + 7; // skip past "\title{"
        continue;
      }
      const inlines = parseInlineLatex(schema, arg.content.trim());
      blocks.push(titleType.create(null, inlines.length ? inlines : []));
      i = arg.end;
      continue;
    }

    // ── \begin{center|flushright|flushleft}...\end{...} ───────────────────
    if (kind === "align-center" || kind === "align-right" || kind === "align-left") {
      const envAlignName =
        kind === "align-center" ? "center" :
        kind === "align-right"  ? "flushright" : "flushleft";
      const alignValue: "center" | "right" | "left" =
        kind === "align-center" ? "center" :
        kind === "align-right"  ? "right"  : "left";
      const beginTagA = `\\begin{${envAlignName}}`;
      const endTagA   = `\\end{${envAlignName}}`;
      const bodyStartA = beginIdx + beginTagA.length;
      const endPosA    = src.indexOf(endTagA, bodyStartA);
      if (endPosA === -1) {
        pushTextAsParagraphs(src.slice(beginIdx, beginIdx + beginTagA.length));
        i = beginIdx + beginTagA.length;
        continue;
      }
      const bodyA = src.slice(bodyStartA, endPosA).trim();
      const inner = buildBlocksFromLatex(schema, bodyA);
      for (const node of inner) {
        if (node.type.name === "paragraph") {
          blocks.push(paragraph.create({ ...node.attrs, textAlign: alignValue }, node.content));
        } else {
          blocks.push(node);
        }
      }
      i = endPosA + endTagA.length;
      continue;
    }

    // ── \begin{...}...\end{...} environments ───────────────────────────────
    const envName = envNameFor(kind);
    if (!envName) { i = beginIdx + 1; continue; }

    const beginTag = `\\begin{${envName}}`;
    const endTag   = `\\end{${envName}}`;
    const bodyStart = beginIdx + beginTag.length;
    const endPos    = src.indexOf(endTag, bodyStart);

    if (endPos === -1) {
      // tag sem fechamento — trata como texto
      pushTextAsParagraphs(src.slice(beginIdx, beginIdx + beginTag.length));
      i = beginIdx + beginTag.length;
      continue;
    }

    const body = src.slice(bodyStart, endPos).trim();
    const blockEnd = endPos + endTag.length;

    // ── Listas ─────────────────────────────────────────────────────────────
    if (isListKind(kind)) {
      const listNode = listNodeFor(kind);
      const listItem = schema.nodes["list_item"];
      if (!listNode || !listItem) {
        pushTextAsParagraphs(body);
      } else {
        const items = body.split(/\\item\b/g).map((x) => x.trim()).filter(Boolean);
        const itemNodes = items.map((it) =>
          listItem.create(null, buildBlocksFromLatex(schema, it))
        );
        if (itemNodes.length) blocks.push(listNode.create(null, itemNodes));
      }
      i = blockEnd;
      continue;
    }

    // ── Poema ──────────────────────────────────────────────────────────────
    if (kind === "poem") {
      const poemType  = schema.nodes["poem"];
      const verseType = schema.nodes["verse"];
      if (!poemType || !verseType) {
        pushTextAsParagraphs(body);
      } else {
        const verseNodes: PMNode[] = [];
        let vi = 0;
        while (vi < body.length) {
          const vIdx = body.indexOf("\\verse", vi);
          if (vIdx === -1) break;
          const arg = readBracedArgAt(body, vIdx + "\\verse".length);
          if (!arg) { vi = vIdx + 6; continue; }
          const inlines = parseInlineLatex(schema, arg.content.trim());
          verseNodes.push(verseType.create(null, inlines.length ? inlines : []));
          vi = arg.end;
        }
        // fallback: sem \verse — cada linha é um verso
        if (!verseNodes.length) {
          for (const line of body.split("\n").map((l) => l.trim()).filter(Boolean)) {
            const inlines = parseInlineLatex(schema, line);
            verseNodes.push(verseType.create(null, inlines.length ? inlines : []));
          }
        }
        if (verseNodes.length) blocks.push(poemType.create(null, verseNodes));
        else pushTextAsParagraphs(body);
      }
      i = blockEnd;
      continue;
    }

    // ── Caixa de dados ─────────────────────────────────────────────────────
    if (kind === "databox") {
      const dataBoxType = schema.nodes["data_box"];
      if (!dataBoxType) {
        pushTextAsParagraphs(body);
      } else {
        // Opção \begin{databox}[wide] → largura 70%; sem opção → 50% (default do schema)
        const optMatch = body.match(/^\[(\w*)\]\s*/);
        const width = optMatch?.[1] === "wide" ? "70" : "50";
        const innerBody = optMatch ? body.slice(optMatch[0].length) : body;
        const innerBlocks = buildBlocksFromLatex(schema, innerBody);
        blocks.push(dataBoxType.create({ width }, innerBlocks));
      }
      i = blockEnd;
      continue;
    }

    // ── Bloco de código ────────────────────────────────────────────────────
    if (kind === "codeblock") {
      const codeBlockType = schema.nodes["code_block"];
      if (!codeBlockType) {
        pushTextAsParagraphs(body);
      } else {
        const textContent = body ? [schema.text(body)] : [];
        blocks.push(codeBlockType.create(null, textContent));
      }
      i = blockEnd;
      continue;
    }

    // fallback
    pushTextAsParagraphs(body);
    i = blockEnd;
  }

  return blocks.length ? blocks : [paragraph.create()];
}

/* ---------------- Upload / image insertion ---------------- */

async function uploadImageFile(file: File, cfg: SmartPasteConfig): Promise<string> {
  const fd = new FormData();
  fd.append("image", file);

  const res = await fetch(cfg.uploadEndpoint, {
    method: "POST",
    headers: { "X-Upload-Token": cfg.uploadToken },
    body: fd,
  });

  if (!res.ok) throw new Error("Upload falhou");
  const json = await res.json();
  if (!json?.success || typeof json?.url !== "string")
    throw new Error("Resposta inválida");
  return json.url;
}

async function insertInlineImageAtSelectionCapped(
  view: EditorView,
  url: string,
  maxWidthPx: number
) {
  const schema = getRuntimeSchema(view);
  const image = ensureNode(schema, "image");

  let widthPx = maxWidthPx;
  try {
    const natural = await getImageNaturalWidth(url);
    if (natural > 0) widthPx = Math.min(natural, maxWidthPx);
  } catch {}

  const node = image.create({ src: url, width: widthPx });
  const tr = view.state.tr.replaceSelectionWith(node);
  view.dispatch(tr.scrollIntoView());
}

/* ---------------- Builders (Word/PDF text) ---------------- */

function buildBlocksFromText(schema: Schema, raw: string): PMNode[] {
  const paragraph = ensureNode(schema, "paragraph");
  const mathInline = ensureNode(schema, "math_inline");
  const textNode = (s: string) => schema.text(s);

  const blocks: PMNode[] = [];
  const lines = normalizePastedText(raw).split("\n");

  for (const line of lines) {
    const inlines: PMNode[] = [];
    const re = /\$(?!\$)(.*?)\$(?!\$)/g;
    let last = 0;
    let m: RegExpExecArray | null;

    while ((m = re.exec(line))) {
      if (m.index > last) inlines.push(textNode(line.slice(last, m.index)));
      inlines.push(mathInline.create({ latex: m[1].trim() }));
      last = m.index + m[0].length;
    }
    if (last < line.length) inlines.push(textNode(line.slice(last)));

    blocks.push(paragraph.create(null, inlines));
  }

  return blocks.length ? blocks : [paragraph.create()];
}

function buildQuestionNode(schema: Schema, parsed: ParsedQuestion): PMNode {
  const question = ensureNode(schema, "question");
  const statement = ensureNode(schema, "statement");

  const statementNode = statement.create(
    null,
    buildBlocksFromText(schema, parsed.statement)
  );

  if (!parsed.options?.length) {
    return question.create(null, [statementNode]);
  }

  const options = ensureNode(schema, "options");
  const option = ensureNode(schema, "option");

  const optionNodes = parsed.options.map((o) =>
    option.create({ letter: o.letter }, buildBlocksFromText(schema, o.text))
  );

  return question.create(null, [statementNode, options.create(null, optionNodes)]);
}

export function buildQuestionNodeLatex(schema: Schema, parsed: ParsedLatexQuestion): PMNode {
  const question = ensureNode(schema, "question");
  const statement = ensureNode(schema, "statement");

  const stmtBlocks = buildBlocksFromLatex(schema, parsed.statementLatex || "");
  const statementNode = statement.create(null, stmtBlocks);

  if (!parsed.options?.length) {
    return question.create(null, [statementNode]);
  }

  const options = ensureNode(schema, "options");
  const option = ensureNode(schema, "option");

  const optionNodes = parsed.options.map((o) =>
    option.create({ letter: o.letter }, buildBlocksFromLatex(schema, o.latex))
  );

  return question.create(null, [statementNode, options.create(null, optionNodes)]);
}

/* ---------------- AnswerKey (LaTeX exam) ---------------- */

export function extractLatexAnswerKey(parsed: ParsedLatexQuestion) {
  const correct = parsed.options?.find((o) => o.correct)?.letter;
  if (!correct) return null;
  return { kind: "mcq", correct };
}

/**
 * - Se o cursor estiver dentro de question_item → substitui só o item
 * - Caso contrário → substitui o doc inteiro
 * + Se vier answerKey e estiver dentro de question_item: seta attrs.answerKey
 */
function replaceDocWithSingleQuestion(
  view: EditorView,
  questionNode: PMNode,
  opts?: { answerKey?: any }
) {
  const { state } = view;
  const { $from } = state.selection;

  let itemDepth: number | null = null;
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === "question_item") {
      itemDepth = d;
      break;
    }
  }

  if (itemDepth !== null) {
    const from = $from.before(itemDepth);
    const to = $from.after(itemDepth);

    const schema = getRuntimeSchema(view);
    const questionItem = ensureNode(schema, "question_item");

    const innerNodes = questionNode.content.content; // PMNode[]
    const prevAttrs = ($from.node(itemDepth).attrs ?? {}) as any;
    const nextAttrs =
      opts?.answerKey !== undefined
        ? { ...prevAttrs, answerKey: opts.answerKey }
        : prevAttrs;

    const newItem = questionItem.create(nextAttrs, innerNodes);

    let tr = state.tr.replaceWith(from, to, newItem);

    const end = tr.doc.resolve(tr.mapping.map(from) + newItem.nodeSize - 1);
    tr = tr.setSelection(TextSelection.near(end));

    view.dispatch(tr.scrollIntoView());
    return;
  }

  let tr = state.tr.replaceWith(0, state.doc.content.size, questionNode);
  tr = tr.setSelection(TextSelection.near(tr.doc.resolve(tr.doc.content.size)));
  view.dispatch(tr.scrollIntoView());
}

// Retorna true só se o nó não tem texto, imagem nem fórmula — i.e., estrutura vazia de verdade.
// doc.textContent ignora imagens/math, então a checagem simples falha quando o editor
// tem só uma figura: textContent="" mas há conteúdo real, e o próximo paste vira "questão nova".
function nodeIsEffectivelyEmpty(node: PMNode): boolean {
  if (node.textContent.trim()) return false;
  let hasContent = false;
  node.descendants((n: PMNode) => {
    if (n.type.name === "image" || n.type.name === "math_inline" || n.type.name === "math_block") {
      hasContent = true;
      return false;
    }
  });
  return !hasContent;
}

export function createSmartPastePlugin(cfg: SmartPasteConfig) {
  const maxPx = cmToPx(cfg.maxImageWidthCm ?? 8);

  return new Plugin({
    key: smartPastePluginKey,
    props: {
      transformPastedHTML(html: string) {
        return isProbablyWordHTML(html)
          ? cleanWordHTML(html, { stripAllHtmlImages: cfg.stripAllHtmlImages })
          : html;
      },

      handlePaste(view: EditorView, event: ClipboardEvent) {
        const textRaw = extractClipboardText(event);

        // Remove comentários LaTeX antes de processar YAML (para detectar YAML após comentários)
        const textWithoutComments = isProbablyLatexSource(textRaw)
          ? stripLatexComments(textRaw)
          : textRaw;

        // Extrai YAML se houver e remove do texto
        const yamlMeta = parseYamlMeta(textWithoutComments);
        const textWithoutYaml = yamlMeta ? removeYamlFrontmatter(textWithoutComments) : textWithoutComments;

        // Notifica callback se YAML foi extraído
        if (yamlMeta && cfg.onYamlMetadata) {
          cfg.onYamlMetadata(yamlMeta);
        }

        const latexParsed =
          textWithoutYaml && isProbablyLatexSource(textWithoutYaml)
            ? parseQuestionFromLatexText(textWithoutYaml)
            : null;

        const textForTextParse = latexParsed
          ? ""
          : looksLikePdfText(textWithoutYaml)
            ? normalizePdfText(textWithoutYaml)
            : textWithoutYaml;

        const parsed = latexParsed
          ? null
          : textForTextParse
            ? parseQuestionFromText(textForTextParse)
            : null;

        const images = collectClipboardImages(event);
        const html = extractClipboardHTML(event);
        if (!images.length) images.push(...extractDataImageFilesFromHTML(html));

        // Determina o "container relevante": question_item em que o cursor está (se houver)
        // ou o doc inteiro. Só reestrutura se esse container estiver vazio.
        // Se cursor está em base_text, não reestrutura (só upload de imagem é permitido).
        const { $from: $chk } = view.state.selection;
        let inBaseText = false;
        let curItemDepth: number | null = null;
        for (let d = $chk.depth; d > 0; d--) {
          const name = $chk.node(d).type.name;
          if (name === "base_text") { inBaseText = true; break; }
          if (name === "question_item") { curItemDepth = d; break; }
        }
        const relevantEmpty = !inBaseText && (curItemDepth !== null
          ? nodeIsEffectivelyEmpty($chk.node(curItemDepth))
          : nodeIsEffectivelyEmpty(view.state.doc));

        if (latexParsed && relevantEmpty) {
          event.preventDefault();

          const answerKey = yamlMeta?.gabarito ?? extractLatexAnswerKey(latexParsed);
          const questionNode = buildQuestionNodeLatex(getRuntimeSchema(view), latexParsed);

          replaceDocWithSingleQuestion(view, questionNode, { answerKey, ...yamlMeta });

          if (images.length) {
            (async () => {
              for (const f of images) {
                const url = await uploadImageFile(f, cfg);
                await insertInlineImageAtSelectionCapped(view, url, maxPx);
              }
            })();
          }
          return true;
        }

        if (parsed && relevantEmpty) {
          event.preventDefault();
          const questionNode = buildQuestionNode(getRuntimeSchema(view), parsed);
          replaceDocWithSingleQuestion(view, questionNode);

          if (images.length) {
            (async () => {
              for (const f of images) {
                const url = await uploadImageFile(f, cfg);
                await insertInlineImageAtSelectionCapped(view, url, maxPx);
              }
            })();
          }
          return true;
        }

        if (images.length && !textRaw.trim()) {
          event.preventDefault();
          (async () => {
            for (const f of images) {
              const url = await uploadImageFile(f, cfg);
              await insertInlineImageAtSelectionCapped(view, url, maxPx);
            }
          })();
          return true;
        }

        return false;
      },
    },
  });
}

/* ---------------- YAML frontmatter ---------------- */

/** Remove o bloco YAML frontmatter (---...---) do início do texto */
function removeYamlFrontmatter(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith("---")) return text;

  const endIdx = trimmed.indexOf("---", 3);
  if (endIdx === -1) return text;

  return trimmed.slice(endIdx + 3).trim();
}

/* ---------------- LaTeX detection ---------------- */

function isProbablyLatexSource(text: string) {
  const t = text ?? "";
  return (
    /\\begin\{(choices|oneparchoices|enumerate|itemize|tabular|table)\}/.test(t) ||
    /\\(textbf|textit|emph|underline|includegraphics)\b/.test(t) ||
    /\\(choice|correctchoice|CorrectChoice)\b/.test(t) ||
    /\\(label|ref|title)\{/.test(t) ||
    /\$[^\$]+\$/.test(t) ||
    /\\\(|\\\)|\\\[|\\\]/.test(t) ||
    /\\question\b/.test(t)
  );
}

/* -------- helpers finais -------- */

function extractClipboardHTML(e: ClipboardEvent) {
  return e.clipboardData?.getData("text/html") || "";
}

function extractClipboardText(e: ClipboardEvent) {
  const dt = e.clipboardData;
  if (!dt) return "";
  const plain = dt.getData("text/plain") || "";
  if (plain.trim()) return normalizePastedText(plain);
  const html = dt.getData("text/html") || "";
  return html ? normalizePastedText(htmlToPlainText(html)) : "";
}

function collectClipboardImages(e: ClipboardEvent): File[] {
  const out: File[] = [];
  const items = e.clipboardData?.items ?? [];
  for (const it of items) {
    if (it.kind === "file" && it.type.startsWith("image/")) {
      const f = it.getAsFile();
      if (f) out.push(f);
    }
  }
  return out;
}

function extractDataImageFilesFromHTML(html: string): File[] {
  const files: File[] = [];
  const re = /<img[^>]+src=["'](data:image\/[^"']+)["']/gi;
  let m: RegExpExecArray | null;
  let i = 1;
  while ((m = re.exec(html))) {
    const f = dataUrlToFile(m[1], `pasted-${i++}`);
    if (f) files.push(f);
  }
  return files;
}

function dataUrlToFile(dataUrl: string, filename: string) {
  const m = dataUrl.match(/^data:(.+);base64,(.+)$/);
  if (!m) return null;
  const bin = atob(m[2]);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new File([u8], filename, { type: m[1] });
}
