// src/Components/Questions/QuestionRendererBase.tsx
"use client";

import React from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
import "katex/contrib/mhchem";
import { essayPartLabel, shouldShowEssayPartLabels } from "@/lib/questionRules";
import type { OptionPermutation } from "@/lib/GeraTiposDeProva";
import type { AssertiveListFrag } from "@/lib/pagination";
import type { CanonicalLineMap } from "@/lib/lineRefMeasure";
import { formatLineRef } from "@/lib/lineRefMeasure";

type PMNode = {
  type: string;
  attrs?: any;
  text?: string;
  marks?: any[];
  content?: PMNode[];
};

type Props = {
  content: PMNode | string;
  mode: "default" | "prova";
  // Parâmetros de fragmentação (opcional) - índices 1-based
  fragmentRender?: {
    textBlocks?: number[];  // quais blocos de texto renderizar
    options?: number[];     // quais opções renderizar
    assertiveListFrag?: AssertiveListFrag; // filtro de itens dentro de uma assertive-list
  };
  baseTextSections?: Array<{
    id: string;
    tag: string;
    blockCount: number;
    hidden?: boolean;
  }>;
  onToggleBaseTextSection?: (id: string) => void;
  // Permutação de alternativas (tipos de prova)
  permutation?: OptionPermutation | null;
  /** Larguras comprometidas vindas do pai (sobrepõe localStorage na renderização) */
  imageWidthProp?: Record<string, number>;
  /** Alinhamentos comprometidos vindos do pai (sobrepõe localStorage na renderização) */
  imageAlignProp?: Record<string, "left" | "center" | "right">;
  /** Chamado no pointerup com (id, novaLargura) para acionar re-paginação */
  onImageResizeCommit?: (id: string, width: number) => void;
  /** Larguras (%) das caixas de dados, vindas do pai */
  dataBoxWidthProp?: Record<string, number>;
  /** Chamado no pointerup com (key, novaLargura%) */
  onDataBoxWidthCommit?: (key: string, width: number) => void;
  /** Renderiza alternativas em linha (estilo oneparchoices do LaTeX) */
  inlineOptions?: boolean;
  /** Chamado ao clicar no botão de alternar modo de opções */
  onToggleInlineOptions?: () => void;
  /** Mapa canônico de linhas por âncora (base_text ou statement) */
  lineMap?: CanonicalLineMap | null;
  /** Layout atual da prova — seleciona qual sub-mapa usar */
  layoutKey?: "2col" | "1col" | "acessivel";
  /** Questão MCQ convertida em discursiva na prova: não desenha as alternativas */
  semAlternativas?: boolean;
  /** Altura (cm) do retângulo de resposta; 0/undefined = sem retângulo */
  espacoRespostaCm?: number;
  /** Diagramar: alterar altura (cm) ou remover (0) */
  onEspacoRespostaCommit?: (cm: number) => void;
};

export default function QuestionRendererBase({ content, mode, fragmentRender, baseTextSections, onToggleBaseTextSection, permutation, imageWidthProp, imageAlignProp, onImageResizeCommit, dataBoxWidthProp, onDataBoxWidthCommit, inlineOptions, onToggleInlineOptions, lineMap, layoutKey, semAlternativas, espacoRespostaCm, onEspacoRespostaCommit }: Props) {
  const [espacoDragCm, setEspacoDragCm] = React.useState<number | null>(null);
  const espacoDragRef = React.useRef<{ startY: number; startCm: number; lastCm: number } | null>(null);
  const [imageWidthOverrides, setImageWidthOverrides] = React.useState<
    Record<string, number>
  >({});
  const dragRef = React.useRef<{
    id: string;
    startX: number;
    startW: number;
    lastW: number;
    moved: boolean;
  } | null>(null);

  const [dataBoxWidthOverrides, setDataBoxWidthOverrides] = React.useState<Record<string, number>>({});
  const dataBoxDragRef = React.useRef<{ key: string; startX: number; startW: number; lastW: number } | null>(null);

  const [imageAlignOverrides, setImageAlignOverrides] = React.useState<
    Record<string, "left" | "center" | "right">
  >({});

  // ===== persistência simples (print precisa recuperar o resize) =====
  const LS_W = "pm:imageWidthOverrides:v1";
  const LS_A = "pm:imageAlignOverrides:v1";

  React.useEffect(() => {
    try {
      const w = localStorage.getItem(LS_W);
      if (w) setImageWidthOverrides(JSON.parse(w));
    } catch {}
    try {
      const a = localStorage.getItem(LS_A);
      if (a) setImageAlignOverrides(JSON.parse(a));
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    try {
      localStorage.setItem(LS_W, JSON.stringify(imageWidthOverrides));
    } catch {}
  }, [imageWidthOverrides]);

  React.useEffect(() => {
    try {
      localStorage.setItem(LS_A, JSON.stringify(imageAlignOverrides));
    } catch {}
  }, [imageAlignOverrides]);
  // ================================================================

  let doc: PMNode | null = null;

  try {
    doc = typeof content === "string" ? JSON.parse(content) : content;
  } catch {
    return null;
  }

  if (!doc || doc.type !== "doc") return null;

  const rendered: React.ReactNode[] = [];

  // 1) set_questions direto no doc
  const directSet = findDirectSet(doc);
  if (directSet) {
    rendered.push(renderSetQuestions(directSet, "set-direct"));
    return <div className="question-readonly-root space-y-3">{rendered}</div>;
  }

  // 2) set_questions aninhado em question (doc -> question -> set_questions)
  const nested = findNestedSetInQuestion(doc);
  if (nested) {
    rendered.push(
      renderSetQuestions(nested.setNode, "set-nested", nested.questionNode?.attrs)
    );
    return <div className="question-readonly-root space-y-3">{rendered}</div>;
  }

  // 3) fallback: renderiza question(s) normais
  doc.content?.forEach((node, i) => {
    if (node.type === "question") {
      const isEssayQuestion = node.attrs?.tipo === "Discursiva";

      rendered.push(
        <React.Fragment key={`q-${i}`}>
          {isEssayQuestion ? (
            <div className="question-readonly">
              <div className="question-text space-y-2">
                {renderQuestionLike(node.content ?? [], `q-${i}`)}
              </div>
            </div>
          ) : (
            renderQuestionLike(node.content ?? [], `q-${i}`)
          )}
        </React.Fragment>
      );
    }
  });

  if (rendered.length === 0) return null;
  return <div className="question-readonly-root space-y-3">{rendered}</div>;

  /* ---------------- set_questions ---------------- */

  function findDirectSet(doc: PMNode): PMNode | null {
    return doc.content?.find((n) => n?.type === "set_questions") ?? null;
  }

  function findNestedSetInQuestion(
    doc: PMNode
  ): { setNode: PMNode; questionNode: PMNode } | null {
    const q = doc.content?.find((n) => n?.type === "question") ?? null;
    const setNode = q?.content?.find((n) => n?.type === "set_questions") ?? null;
    if (!q || !setNode) return null;
    return { setNode, questionNode: q };
  }

  function splitSetQuestions(setNode: PMNode): {
    baseTextNode: PMNode | null;
    items: PMNode[];
    groups: PMNode[] | null;  // null = sem question_group (comportamento antigo)
  } {
    const content = setNode.content ?? [];
    const baseTextNode = content.find((n) => n?.type === "base_text") ?? null;
    const hasGroups = content.some((n) => n?.type === "question_group");
    const items: PMNode[] = [];
    for (const child of content) {
      if (child.type === "question_item") items.push(child);
      else if (child.type === "question_group")
        (child.content ?? []).forEach((qi: PMNode) => { if (qi.type === "question_item") items.push(qi); });
    }
    const groups = hasGroups ? content.filter((n) => n?.type === "question_group") : null;
    return { baseTextNode, items, groups };
  }

  function renderSetQuestions(
    setNode: PMNode,
    keyPrefix: string,
    parentQuestionAttrs?: any
  ): React.ReactNode {
    const { baseTextNode, items, groups } = splitSetQuestions(setNode);

    // Discursiva multipartes: só ativa se o set vier marcado explicitamente.
    // Se não houver marcação, mantém o comportamento antigo (não quebra nada).
    const ak = setNode?.attrs?.answerKey ?? parentQuestionAttrs?.answerKey;

    // Essay set: mode="set" indica MCQ (bulk-import seta isso); fallback: verifica options nos items
    const isEssaySet = setNode?.attrs?.mode !== "set" &&
      !items.some((it) => (it.content ?? []).some((n) => n?.type === "options"));

    if (isEssaySet) {
      const selectedTextBlocks = fragmentRender?.textBlocks ?? null;

      const renderEssaySetBlocks = (
        localBaseTextNode: PMNode | null,
        localItems: PMNode[],
        localKeyPrefix: string
      ) => {
        let cursor = 1;

        const pickBlocks = (blocks: React.ReactNode[]) => {
          if (!selectedTextBlocks) {
            const start = cursor;
            cursor += blocks.length;
            return { picked: blocks, hasAny: blocks.length > 0, firstIncluded: start };
          }

          const picked: React.ReactNode[] = [];
          let firstIncluded: number | null = null;
          blocks.forEach((block, idx) => {
            const globalIndex = cursor + idx;
            if (selectedTextBlocks.includes(globalIndex)) {
              picked.push(block);
              if (firstIncluded == null) firstIncluded = globalIndex;
            }
          });
          cursor += blocks.length;
          return { picked, hasAny: picked.length > 0, firstIncluded };
        };

        const renderedParts: React.ReactNode[] = [];

        if (localBaseTextNode) {
          const baseBlocks = renderBaseTextNode(
            localBaseTextNode,
            `${localKeyPrefix}-base`,
            `${localKeyPrefix}-base`
          );
          const { picked } = pickBlocks(baseBlocks);
          if (picked.length > 0) {
            renderedParts.push(
              <div key={`${localKeyPrefix}-base`} className="question-readonly">
                <div className="question-text space-y-2">{picked}</div>
              </div>
            );
          }
        }

        const showLabels = shouldShowEssayPartLabels(localItems.length);
        localItems.forEach((it, idx) => {
          const itemBlocks = (it.content ?? [])
            .filter((n) => n.type === "statement")
            .flatMap((n, j) =>
              renderBlock(
                n,
                `${localKeyPrefix}-essay-${idx}-blk-${j}`,
                `${localKeyPrefix}-essay-${idx}-statement`
              )
            );
          const { picked, hasAny } = pickBlocks(itemBlocks);
          if (!hasAny) return;

          renderedParts.push(
            <div
              key={`${localKeyPrefix}-essay-${idx}`}
              className="flex items-start gap-2"
            >
              {showLabels ? (
                <div className="font-semibold">{essayPartLabel(idx)}</div>
              ) : null}
              <div className="flex-1">
                <div className="question-readonly">
                  <div className="question-text space-y-2">{picked}</div>
                </div>
              </div>
            </div>
          );
        });

        return renderedParts;
      };

      // Set discursivo com question_groups: cada grupo entra como questão, itens como a), b), c)
      if (groups) {
        return (
          <div key={keyPrefix} className="question-set-readonly space-y-3">
            {groups.map((grp, grpIdx) => {
              const grpItems = (grp.content ?? []).filter((n: PMNode) => n?.type === "question_item");
              return (
                <div key={`${keyPrefix}-grp-${grpIdx}`} className="question-group-readonly space-y-2">
                  {renderEssaySetBlocks(
                    grpIdx === 0 ? baseTextNode : null,
                    grpItems,
                    `${keyPrefix}-grp-${grpIdx}`
                  )}
                </div>
              );
            })}
          </div>
        );
      }

      return (
        <div key={keyPrefix} className="question-set-readonly space-y-3">
          {renderEssaySetBlocks(baseTextNode, items, keyPrefix)}
        </div>
      );
    }

    // Fallback: question_set com 1 question_item vira "questão normal"
    // enunciado = base_text + statement/options do item, sem banner
    if (items.length === 1) {
      const it = items[0];
      const mergedNodes: PMNode[] = [
        ...(baseTextNode ? [baseTextNode] : []),
        ...(it?.content ?? []),
      ];

      return (
        <div key={keyPrefix} className="question-set-readonly space-y-3">
          {renderQuestionLike(mergedNodes, `${keyPrefix}-single`)}
        </div>
      );
    }

    // comportamento antigo (set com 2+ itens)
    return (
      <div key={keyPrefix} className="question-set-readonly space-y-3">
        <div className="text-sm font-semibold">
          Use o texto a seguir para responder às próximas {items.length} questões.
        </div>

        {baseTextNode ? (
          <div className="question-readonly">
            <div className="question-text space-y-2">
              {renderBaseTextNode(baseTextNode, `${keyPrefix}-base`, `${keyPrefix}-base`)}
            </div>
          </div>
        ) : null}

        {items.map((it, idx) => (
          <div key={`${keyPrefix}-it-${idx}`} className="question-set-item">
            {renderQuestionLike(it.content ?? [], `${keyPrefix}-it-${idx}`)}
          </div>
        ))}
      </div>
    );
  }

  /* ---------------- question-like rendering ---------------- */

  function renderQuestionLike(nodes: PMNode[], keyPrefix: string): React.ReactNode {
    const allBlocks: React.ReactNode[] = [];
    const allOptions: React.ReactNode[] = [];
    const alf = fragmentRender?.assertiveListFrag;

    nodes.forEach((qNode, j) => {
      if (qNode.type === "base_text" || qNode.type === "statement") {
        const blockStart = allBlocks.length + 1; // índice 1-based do primeiro bloco desta chamada
        if (qNode.type === "base_text") {
          allBlocks.push(
            ...renderBaseTextNode(
              qNode,
              `${keyPrefix}-blk-${j}`,
              `${keyPrefix}-base-${j}`
            )
          );
        } else {
          allBlocks.push(
            ...renderBlock(
              qNode,
              `${keyPrefix}-blk-${j}`,
              `${keyPrefix}-statement-${j}`,
              alf ? { blockStart, assertiveListFrag: alf } : undefined
            )
          );
        }
      }

      if (qNode.type === "options" && !semAlternativas) {
        allOptions.push(...renderOptions(qNode, `${keyPrefix}-opts-${j}`));
      }
    });

    // Espaço para resposta: último bloco de .question-text. Assim a camada de
    // medição já mede a altura e a fragmentação o trata como bloco único
    // (nunca dividido). Controles ficam DENTRO do retângulo: não mudam a altura.
    const espacoCm = espacoDragCm ?? espacoRespostaCm ?? 0;
    if (mode === "prova" && espacoCm > 0) {
      allBlocks.push(
        <div key={`${keyPrefix}-espaco-resposta`} className="espaco-resposta" style={{ height: `${espacoCm}cm` }}>
          <span className="espaco-resposta-label">Resposta</span>
          {onEspacoRespostaCommit && (
            <div className="print:hidden no-print">
              <button
                type="button"
                onClick={() => onEspacoRespostaCommit(0)}
                className="absolute right-1 top-1 rounded px-1 text-xs text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                title="Remover espaço para resposta"
              >
                ×
              </button>
              <div
                className="absolute bottom-0 left-0 right-0 flex h-3 cursor-ns-resize select-none items-center justify-center text-[10px] text-slate-300 hover:bg-slate-50 hover:text-slate-500"
                title="Arraste para ajustar a altura"
                onPointerDown={(e) => {
                  e.preventDefault();
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  espacoDragRef.current = { startY: e.clientY, startCm: espacoCm, lastCm: espacoCm };
                }}
                onPointerMove={(e) => {
                  const d = espacoDragRef.current;
                  if (!d || !(e.buttons & 1)) return;
                  const PX_POR_CM = 96 / 2.54;
                  const cm = Math.max(1, Math.round((d.startCm + (e.clientY - d.startY) / PX_POR_CM) * 2) / 2);
                  if (cm !== d.lastCm) {
                    d.lastCm = cm;
                    setEspacoDragCm(cm);
                  }
                }}
                onPointerUp={() => {
                  const d = espacoDragRef.current;
                  espacoDragRef.current = null;
                  setEspacoDragCm(null);
                  if (d && d.lastCm !== d.startCm) onEspacoRespostaCommit(d.lastCm);
                }}
              >
                {espacoCm.toLocaleString("pt-BR")} cm
              </div>
            </div>
          )}
        </div>
      );
    }

    // Aplicar filtro de fragmentação (índices 1-based)
    const blocks = fragmentRender?.textBlocks
      ? allBlocks.filter((_, idx) => fragmentRender.textBlocks!.includes(idx + 1))
      : allBlocks;

    const options = fragmentRender?.options
      ? allOptions.filter((_, idx) => fragmentRender.options!.includes(idx + 1))
      : allOptions;

    return (
      <div className="question-readonly">
        {blocks.length > 0 && (
          <div className="question-text space-y-2">{blocks}</div>
        )}

        {options.length > 0 && (
          <div className="relative">
            {mode === "prova" && onToggleInlineOptions && (
              <button
                type="button"
                className="no-print"
                onClick={onToggleInlineOptions}
                title={inlineOptions ? "Voltar para modo coluna" : "Modo linha (oneparchoices)"}
                style={{
                  position: "absolute",
                  right: -6,
                  top: -2,
                  width: 18,
                  height: 18,
                  fontSize: 11,
                  lineHeight: "18px",
                  textAlign: "center",
                  borderRadius: 4,
                  background: inlineOptions ? "rgba(59,130,246,0.15)" : "rgba(0,0,0,0.08)",
                  cursor: "pointer",
                  border: "none",
                  userSelect: "none",
                  color: inlineOptions ? "#2563eb" : undefined,
                }}
              >
                {inlineOptions ? "↕" : "↔"}
              </button>
            )}
            <div className={`question-options mt-3${inlineOptions ? " flex flex-row flex-wrap justify-between items-baseline" : " space-y-1"}`}>
              {options}
            </div>
          </div>
        )}
      </div>
    );
  }

  function renderBaseTextNode(
    node: PMNode,
    keyPrefix: string,
    lineScope: string
  ): React.ReactNode[] {
    const blocks = renderBlock(node, keyPrefix, lineScope);
    if (!baseTextSections || baseTextSections.length === 0) return blocks;

    const rendered: React.ReactNode[] = [];
    let cursor = 1;

    baseTextSections.forEach((section, sectionIdx) => {
      const sectionBlocks = blocks.slice(cursor - 1, cursor - 1 + section.blockCount);
      const sectionStart = cursor;
      sectionBlocks.forEach((block, blockIdx) => {
        const globalIndex = sectionStart + blockIdx;
        const isSectionStart = globalIndex === sectionStart;
        if (isSectionStart) {
          const showLabel = !section.hidden;
          const showToggle = mode === "prova" && !!onToggleBaseTextSection;
          rendered.push(
            <div
              key={`${keyPrefix}-section-${section.id}-${sectionIdx}`}
              className="space-y-1"
            >
              {(showLabel || showToggle) ? (
                <div className="flex items-center gap-2">
                  {showLabel ? (
                    <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-600">
                      {`Texto ${section.tag}`}
                    </div>
                  ) : null}
                  {showToggle ? (
                    <button
                      type="button"
                      className="no-print text-[10px] text-slate-400 hover:text-slate-600 border border-slate-200 rounded px-1"
                      onClick={() => onToggleBaseTextSection(section.id)}
                      title={section.hidden ? `Mostrar label "Texto ${section.tag}"` : `Ocultar label "Texto ${section.tag}"`}
                    >
                      {section.hidden ? `+ Texto ${section.tag}` : `× Texto ${section.tag}`}
                    </button>
                  ) : null}
                </div>
              ) : null}
              {block}
            </div>
          );
          return;
        }
        rendered.push(block);
      });
      cursor += section.blockCount;
    });

    if (cursor - 1 < blocks.length) {
      rendered.push(...blocks.slice(cursor - 1));
    }

    return rendered;
  }

  function renderBlock(
    node: PMNode,
    keyPrefix: string,
    lineScope?: string,
    blockFilter?: { blockStart: number; assertiveListFrag: AssertiveListFrag }
  ): React.ReactNode[] {
    return (
      node.content?.flatMap((child, i) => {
        const key = `${keyPrefix}-${i}`;
        const scopeAttrs = lineScope
          ? ({ "data-line-scope": lineScope } as Record<string, string>)
          : undefined;

        if (child.type === "paragraph") {
          const align = child?.attrs?.textAlign as
            | "left"
            | "right"
            | "center"
            | "justify"
            | undefined;

          const style: React.CSSProperties | undefined = align
            ? { textAlign: align }
            : undefined;

          const numbered = !!child.attrs?.numbered;

          return (
            <p
              key={key}
              className="leading-snug"
              style={style}
              {...scopeAttrs}
              {...(numbered ? { "data-numbered": "true" } : {})}
            >
              {renderInline(child)}
            </p>
          );
        }

        if (child.type === "assertive_list" || child.type === "bullet_list" || child.type === "ordered_list" || child.type === "roman_list" || child.type === "alpha_list") {
          const currentBlock = (blockFilter?.blockStart ?? 1) + i;
          const af = blockFilter?.assertiveListFrag;
          const shouldFilter = af && af.blockIdx === currentBlock;
          const listContent = shouldFilter
            ? (child.content ?? []).slice(af!.itemFrom - 1, af!.itemTo)
            : (child.content ?? []);
          const filteredChild = shouldFilter
            ? { ...child, attrs: { ...(child.attrs ?? {}), start: af!.itemFrom }, content: listContent }
            : child;
          return (
            <div key={key} className="leading-snug" {...scopeAttrs}>
              {renderInline(filteredChild)}
            </div>
          );
        }

        if (child.type === "poem") {
          const numbered = !!child.attrs?.numbered;
          const verses = child.content ?? [];
          // Cada verso é um bloco independente para permitir fragmentação verso a verso.
          // Versos consecutivos não têm gap (poem-verse + poem-verse { margin-top: 0 }).
          let nonEmptyCount = 0;
          return verses.map((verse, vi) => {
            const isEmpty = !verse.content || verse.content.length === 0;
            if (!isEmpty) nonEmptyCount++;
            const lineNum = numbered && !isEmpty && nonEmptyCount % 5 === 0 ? nonEmptyCount : undefined;
            const verseNumbered = !!verse.attrs?.numbered && !isEmpty;
            return (
              <div
                key={`${key}-v${vi}`}
                className="poem-verse"
                {...(vi === 0 ? scopeAttrs : {})}
                {...(numbered ? { "data-poem-numbered": "true" } : {})}
                {...(lineNum ? { "data-line-num": String(lineNum) } : {})}
                {...(verseNumbered ? { "data-numbered": "true" } : {})}
              >
                {renderInline(verse)}
              </div>
            );
          });
        }

        if (child.type === "credits") {
          return (
            <p key={key} className="credits" {...scopeAttrs}>
              {child.content?.map((c, ci) => <React.Fragment key={ci}>{renderInline(c)}</React.Fragment>)}
            </p>
          );
        }

        if (child.type === "data_box") {
          const defaultW = child.attrs?.width === "70" ? 70 : 50;
          const w = (dataBoxWidthProp?.[key] ?? dataBoxWidthOverrides[key]) ?? defaultW;

          if (mode !== "prova") {
            return (
              <div key={key} className="data-box" style={{ width: `${w}%` }} {...scopeAttrs}>
                {renderBlock(child, key, lineScope)}
              </div>
            );
          }

          const onDbPointerDown = (e: React.PointerEvent) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            dataBoxDragRef.current = { key, startX: e.clientX, startW: w, lastW: w };
          };
          const onDbPointerMove = (e: React.PointerEvent) => {
            const d = dataBoxDragRef.current;
            if (!d) return;
            // Dragging left = wider (negative dx = positive delta%)
            const dx = e.clientX - d.startX;
            const next = Math.min(90, Math.max(30, Math.round(d.startW - dx / 3.2)));
            d.lastW = next;
            setDataBoxWidthOverrides(prev => prev[d.key] === next ? prev : { ...prev, [d.key]: next });
          };
          const onDbPointerUp = (e: React.PointerEvent) => {
            const d = dataBoxDragRef.current;
            if (!d) return;
            dataBoxDragRef.current = null;
            try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch {}
            onDataBoxWidthCommit?.(d.key, d.lastW);
          };

          return (
            <div
              key={key}
              style={{ position: "relative", marginLeft: "auto", marginRight: 0, width: `${w}%` }}
              onPointerMove={onDbPointerMove}
              onPointerUp={onDbPointerUp}
              {...scopeAttrs}
            >
              <div className="data-box" style={{ width: "100%" }}>
                {renderBlock(child, key, lineScope)}
              </div>
              <span
                className="no-print"
                onPointerDown={onDbPointerDown}
                style={{
                  position: "absolute",
                  left: -6,
                  top: "50%",
                  transform: "translateY(-50%)",
                  width: 12,
                  height: 24,
                  cursor: "ew-resize",
                  background: "rgba(0,0,0,0.08)",
                  borderRadius: 4,
                }}
                title="Arraste para redimensionar"
              />
            </div>
          );
        }

        return (
          <div key={key} className="leading-snug" {...scopeAttrs}>
            {renderInline(child)}
          </div>
        );
      }) ?? []
    );
  }

  function renderOptions(node: PMNode, keyPrefix: string): React.ReactNode[] {
    // Aplicar permutação se fornecida
    let options = node.content ?? [];

    if (permutation && options.length > 0) {
      // Clonar e aplicar nova letra a cada opção
      const permutedOptions = options.map((opt) => {
        const originalLetter = opt.attrs?.letter ?? "A";
        const newLetter = permutation[originalLetter] ?? originalLetter;

        return {
          ...opt,
          attrs: {
            ...opt.attrs,
            letter: newLetter,
          },
        };
      });

      // Ordenar por nova letra (A, B, C, D, E)
      permutedOptions.sort((a, b) => {
        const letterA = a.attrs?.letter ?? "A";
        const letterB = b.attrs?.letter ?? "B";
        return letterA.localeCompare(letterB);
      });

      options = permutedOptions;
    }

    return (
      options.map((opt, i) => {
        const letter = opt.attrs?.letter ?? "?";
        const firstInlineType = opt.content?.[0]?.content?.[0]?.type;
        const startsWithMathOrImage = firstInlineType === 'math_inline' || firstInlineType === 'math_block' || firstInlineType === 'image';
        return (
          <div key={`${keyPrefix}-opt-${i}`} className={`${inlineOptions ? "flex items-baseline gap-1" : "flex items-start gap-2"}${startsWithMathOrImage ? " starts-with-math" : ""}`}>
            <span>({letter})</span>
            {inlineOptions ? (
              <span>{renderInline(opt)}</span>
            ) : (
              <div className="flex-1">{renderInline(opt)}</div>
            )}
          </div>
        );
      })
    );
  }

  function renderInline(node: PMNode): React.ReactNode {
    if (!node) return null;

    if (node.type === "text") {
      return applyMarks(node.text ?? "", node.marks);
    }

    if (node.type === "line_ref") {
      const anchorId = node.attrs?.anchorId;
      const resolvedLine = anchorId && lineMap && layoutKey
        ? lineMap[layoutKey]?.[anchorId]
        : undefined;
      return (
        <span className="line-ref" data-line-ref={anchorId}>
          {formatLineRef(resolvedLine)}
        </span>
      );
    }

    if (node.type === "math_inline") {
      return (
        <span
          className="math-inline"
          dangerouslySetInnerHTML={{
            __html: katex.renderToString(node.attrs?.latex ?? "", {
              throwOnError: false,
              displayMode: false,
            }),
          }}
        />
      );
    }

    if (node.type === "image") {
      // default mode: usa attrs direto
      if (mode === "default") {
        const widthPx = Number(node.attrs?.width ?? 0);
        const align = node.attrs?.align as "left" | "center" | "right" | undefined;

        const isSmall = !!widthPx && widthPx <= 280;

        const style: React.CSSProperties = {
          width: widthPx ? `${widthPx}px` : "auto",
          height: "auto",
          display: isSmall ? "inline-block" : "block",
          verticalAlign: isSmall ? "top" : undefined,
        };

        if (align === "center") {
          style.marginLeft = "auto";
          style.marginRight = "auto";
        } else if (align === "right") {
          style.marginLeft = "auto";
          style.marginRight = "0";
        } else {
          style.marginLeft = "0";
          style.marginRight = isSmall ? "8px" : "auto";
        }

        return (
          <img
            src={node.attrs?.src}
            style={style}
            className="my-2"
            alt=""
            data-id={node.attrs?.id || undefined}
          />
        );
      }

      // prova mode: resize + centralizar override (persistido via localStorage)
      const id = node.attrs?.id as string | undefined;
      const baseWidthPx = Number(node.attrs?.width ?? 0);
      const widthPx = (id ? (imageWidthProp?.[id] ?? imageWidthOverrides[id]) : undefined) ?? baseWidthPx;

      const baseAlign = node.attrs?.align as "left" | "center" | "right" | undefined;
      const propAlign = id ? imageAlignProp?.[id] : undefined;
      const overrideAlign = id ? imageAlignOverrides[id] : undefined;
      const align = (propAlign ?? overrideAlign ?? baseAlign) as
        | "left"
        | "center"
        | "right"
        | undefined;

      const isSmall = !!widthPx && widthPx <= 280;

      const style: React.CSSProperties = {
        width: widthPx ? `${widthPx}px` : "auto",
        height: "auto",
        display: isSmall ? "inline-block" : "block",
        verticalAlign: isSmall ? "top" : undefined,
      };

      if (align === "center") {
        style.marginLeft = "auto";
        style.marginRight = "auto";
      } else if (align === "right") {
        style.marginLeft = "auto";
        style.marginRight = "0";
      } else {
        style.marginLeft = "0";
        style.marginRight = isSmall ? "8px" : "auto";
      }

      const onPointerDown = (e: React.PointerEvent) => {
        if (!id) return;
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        const wrapper = (e.currentTarget as HTMLElement).parentElement;
        const imgEl = wrapper?.querySelector(
          `img[data-id="${id}"]`
        ) as HTMLImageElement | null;
        const measuredW = imgEl
          ? Math.round(imgEl.getBoundingClientRect().width)
          : 0;
        const startW = widthPx || baseWidthPx || measuredW || 0;
        dragRef.current = { id, startX: e.clientX, startW, lastW: startW, moved: false };
      };

      const onPointerMove = (e: React.PointerEvent) => {
        const d = dragRef.current;
        if (!d) return;
        const dx = e.clientX - d.startX;
        if (!d.moved && Math.abs(dx) < 2) return;
        d.moved = true;
        const next = Math.max(40, Math.round(d.startW + dx));
        d.lastW = next;
        setImageWidthOverrides((prev) =>
          prev[d.id] === next ? prev : { ...prev, [d.id]: next }
        );
      };

      const onPointerUp = (e: React.PointerEvent) => {
        const d = dragRef.current;
        if (!d) return;
        dragRef.current = null;
        try {
          (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        } catch {}
        if (d.moved) onImageResizeCommit?.(d.id, d.lastW);
      };

      return (
        <span
          style={{
            position: "relative",
            display:
              align === "center" || align === "right" ? "table" : "inline-block",
            verticalAlign:
              align === "center" || align === "right" ? undefined : "top",
            marginLeft: align === "center" || align === "right" ? "auto" : undefined,
            marginRight:
              align === "center" ? "auto" : align === "right" ? 0 : undefined,
          }}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        >
          <img
            src={node.attrs?.src}
            style={style}
            className="my-2"
            alt=""
            data-id={id || undefined}
          />

          {id ? (() => {
            const currentAlign: "left" | "center" | "right" =
              align === "center" ? "center" : align === "right" ? "right" : "left";
            const nextAlign: "left" | "center" | "right" =
              currentAlign === "center" ? "right" : currentAlign === "right" ? "left" : "center";
            const nextLetter =
              nextAlign === "center" ? "C" : nextAlign === "right" ? "D" : "E";
            const nextTitle =
              nextAlign === "center"
                ? "Centralizar"
                : nextAlign === "right"
                  ? "Alinhar à direita"
                  : "Alinhar à esquerda";
            return (
              <button
                className="no-print"
                type="button"
                onClick={() =>
                  setImageAlignOverrides((prev) => ({ ...prev, [id]: nextAlign }))
                }
                style={{
                  position: "absolute",
                  left: -6,
                  top: "50%",
                  transform: "translateY(-50%)",
                  width: 18,
                  height: 18,
                  fontSize: 12,
                  lineHeight: "18px",
                  textAlign: "center",
                  borderRadius: 4,
                  background: "rgba(0,0,0,0.08)",
                  cursor: "pointer",
                  border: "none",
                  userSelect: "none",
                }}
                title={nextTitle}
              >
                {nextLetter}
              </button>
            );
          })() : null}

          {id ? (
            <span
              className="no-print"
              onPointerDown={onPointerDown}
              style={{
                position: "absolute",
                right: -6,
                top: "50%",
                transform: "translateY(-50%)",
                width: 12,
                height: 24,
                cursor: "ew-resize",
                background: "rgba(0,0,0,0.08)",
                borderRadius: 4,
              }}
              title="Arraste para redimensionar"
            />
          ) : null}
        </span>
      );
    }

    if (node.type === "bullet_list") {
      return (
        <ul>
          {node.content?.map((li, i) => (
            <React.Fragment key={i}>{renderInline(li)}</React.Fragment>
          ))}
        </ul>
      );
    }

    if (node.type === "ordered_list") {
      const start = Number(node.attrs?.start) || undefined;
      return (
        <ol start={start}>
          {node.content?.map((li, i) => (
            <React.Fragment key={i}>{renderInline(li)}</React.Fragment>
          ))}
        </ol>
      );
    }

    if (node.type === "roman_list") {
      const start = Number(node.attrs?.start) || undefined;
      return (
        <ol className="roman-list" start={start}>
          {node.content?.map((li, i) => (
            <React.Fragment key={i}>{renderInline(li)}</React.Fragment>
          ))}
        </ol>
      );
    }

    if (node.type === "alpha_list") {
      const start = Number(node.attrs?.start) || undefined;
      return (
        <ol className="alpha-list" start={start}>
          {node.content?.map((li, i) => (
            <React.Fragment key={i}>{renderInline(li)}</React.Fragment>
          ))}
        </ol>
      );
    }

    if (node.type === "assertive_list") {
      return (
        <ul className="assertive-list">
          {node.content?.map((li, i) => (
            <React.Fragment key={i}>{renderInline(li)}</React.Fragment>
          ))}
        </ul>
      );
    }

    // Poema/créditos dentro de alternativa: sem isso caem no fallback de <span> e os versos viram uma linha só
    if (node.type === "poem") {
      return (
        <div className="poem">
          {node.content?.map((verse, i) => (
            <div key={i} className="poem-verse">{renderInline(verse)}</div>
          ))}
        </div>
      );
    }

    if (node.type === "credits") {
      return (
        <p className="credits">
          {node.content?.map((c, i) => <React.Fragment key={i}>{renderInline(c)}</React.Fragment>)}
        </p>
      );
    }

    if (node.type === "list_item") {
      return (
        <li>
          <div className="list-item-content">
            {node.content?.map((c, i) => (
              <React.Fragment key={i}>{renderInline(c)}</React.Fragment>
            ))}
          </div>
        </li>
      );
    }

    if (node.content) {
      return node.content.map((c, i) => <span key={i}>{renderInline(c)}</span>);
    }

    return null;
  }

  function applyMarks(text: string, marks?: any[]) {
    if (!marks || marks.length === 0) return text;

    return marks.reduce<React.ReactNode>((acc, mark) => {
      if (mark.type === "strong") return <strong>{acc}</strong>;
      if (mark.type === "em") return <em>{acc}</em>;
      if (mark.type === "underline") return <u>{acc}</u>;
      if (mark.type === "code") return <code>{acc}</code>;
      if (mark.type === "subscript") return <sub>{acc}</sub>;
      if (mark.type === "superscript") return <sup>{acc}</sup>;
      if (mark.type === "text_anchor") {
        return (
          <span className="text-anchor" data-anchor-id={mark.attrs?.id}>
            {acc}
          </span>
        );
      }
      return acc;
    }, text);
  }
}
