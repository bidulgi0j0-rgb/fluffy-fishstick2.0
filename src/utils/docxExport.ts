import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import type { BookDiagram, BookRecord, LogicalStage } from '../types';
import { isSafeHttpUrl } from './youtube';

const FONT_SERIF = 'Noto Serif KR';
const FONT_SANS = 'Malgun Gothic';
const COLOR_INK = '1C1917';
const COLOR_SECONDARY = '57534E';
const COLOR_MUTED = '78716C';
const COLOR_LAPIS = '1E3A5F';
const COLOR_LAPIS_SOFT = 'EEF3F8';
const COLOR_RULE = 'D6D0C4';
const COLOR_TINT = 'F4F1EB';
const COLOR_WARN_BG = 'FBF5EE';
const COLOR_WARN_BORDER = 'B45309';

// A4 portrait in twips (210mm x 297mm)
const A4_WIDTH = 11906;
const A4_HEIGHT = 16838;
const MARGIN_TOP = 1440;
const MARGIN_BOTTOM = 1360;
const MARGIN_LEFT = 1280;
const MARGIN_RIGHT = 1280;
const CONTENT_WIDTH_TWIPS = A4_WIDTH - MARGIN_LEFT - MARGIN_RIGHT;

const STAGE_DESCRIPTOR: Record<LogicalStage, string> = {
  개념: '개념 · 핵심 정의',
  원인: '원인 · 작동 원리',
  방법: '방법 · 해결 전략',
  실천: '실천 · 현장 적용',
};

function sanitizeFilename(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 56);
  return cleaned || '단행본';
}

export function buildDocxFilename(book: BookRecord): string {
  return `${sanitizeFilename(book.domain)}_${sanitizeFilename(book.title)}_v${book.volumeNumber}.docx`;
}

/**
 * Splits prose text so [추가] markers stand out cleanly without breaking justification.
 */
function buildProseRuns(text: string): TextRun[] {
  const parts = text.split(/(\[추가\])/g);
  return parts
    .filter((part) => part.length > 0)
    .map((part) => {
      if (part === '[추가]') {
        return new TextRun({
          text: part,
          bold: true,
          color: COLOR_LAPIS,
          font: FONT_SANS,
          size: 20,
        });
      }
      return new TextRun({
        text: part,
        color: COLOR_INK,
        font: FONT_SANS,
        size: 21,
      });
    });
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 3,
): string[] {
  const lines: string[] = [];
  let current = '';
  for (const ch of text) {
    const candidate = current + ch;
    if (ctx.measureText(candidate).width > maxWidth && current.length > 0) {
      lines.push(current);
      current = ch;
      if (lines.length === maxLines - 1) {
        break;
      }
    } else {
      current = candidate;
    }
  }
  const consumed = lines.join('').length;
  const remainder = text.slice(consumed).trim();
  if (remainder) {
    let last = remainder;
    while (ctx.measureText(last).width > maxWidth && last.length > 1) {
      last = last.slice(0, -1);
    }
    if (last.length < remainder.length && last.length > 1) {
      last = `${last.slice(0, -1)}…`;
    }
    lines.push(last);
  } else if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

async function renderDiagramToPng(
  diagram: BookDiagram,
  stage: LogicalStage,
): Promise<{ data: Uint8Array; width: number; height: number } | null> {
  if (typeof document === 'undefined') return null;

  const nodes = diagram.nodes.slice(0, 6);
  if (nodes.length < 2) return null;

  const logicalW = 1040;
  let logicalH = 340;
  if (diagram.type === 'matrix') {
    const rows = Math.ceil(nodes.length / 2);
    logicalH = Math.max(280, 102 + rows * 138);
  } else if (diagram.type === 'hierarchy') {
    logicalH = 390;
  } else {
    logicalH = nodes.length <= 3 ? 260 : 400;
  }

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = logicalW * scale;
  canvas.height = logicalH * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.scale(scale, scale);
  ctx.fillStyle = '#FBF9F5';
  ctx.fillRect(0, 0, logicalW, logicalH);

  ctx.strokeStyle = '#E5E0D5';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(1, 1, logicalW - 2, logicalH - 2);

  // Subtle top accent band
  ctx.fillStyle = '#1E3A5F';
  ctx.fillRect(0, 0, logicalW, 4);

  // Header strip
  ctx.fillStyle = '#1E3A5F';
  ctx.font = 'bold 16px "Noto Sans KR", "Malgun Gothic", sans-serif';
  ctx.textBaseline = 'top';
  const typeLabel =
    diagram.type === 'flow' ? '흐름 도해' : diagram.type === 'matrix' ? '대조 매트릭스' : '구조 계층도';
  ctx.fillText(`${stage} · ${typeLabel}`, 28, 22);

  ctx.fillStyle = '#57534E';
  ctx.font = '15px "Noto Sans KR", "Malgun Gothic", sans-serif';
  const captionLines = wrapCanvasText(ctx, diagram.caption, logicalW - 210, 1);
  ctx.fillText(captionLines[0], 185, 23);

  ctx.strokeStyle = '#E5E0D5';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(28, 56);
  ctx.lineTo(logicalW - 28, 56);
  ctx.stroke();

  const drawNode = (
    x: number,
    y: number,
    w: number,
    h: number,
    title: string,
    detail: string,
    highlight = false,
  ) => {
    ctx.fillStyle = highlight ? '#1E3A5F' : '#FFFFFF';
    roundRect(ctx, x, y, w, h, 8);
    ctx.fill();
    ctx.strokeStyle = highlight ? '#1E3A5F' : '#CFC8BA';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = highlight ? '#FFFFFF' : '#1C1917';
    ctx.font = 'bold 18px "Noto Sans KR", "Malgun Gothic", sans-serif';
    const tLines = wrapCanvasText(ctx, title, w - 28, 1);
    ctx.fillText(tLines[0], x + 14, y + 18);

    ctx.fillStyle = highlight ? '#E2E8F0' : '#57534E';
    ctx.font = '14px "Noto Sans KR", "Malgun Gothic", sans-serif';
    const dLines = wrapCanvasText(ctx, detail, w - 28, 3);
    dLines.forEach((line, idx) => {
      ctx.fillText(line, x + 14, y + 50 + idx * 21);
    });
  };

  if (diagram.type === 'hierarchy') {
    const rootW = 470;
    const rootH = 112;
    const rootX = (logicalW - rootW) / 2;
    const rootY = 82;
    drawNode(rootX, rootY, rootW, rootH, nodes[0].title, nodes[0].detail, true);

    const children = nodes.slice(1);
    const gap = 20;
    const totalW = logicalW - 56;
    const childW = (totalW - gap * (children.length - 1)) / children.length;
    const childY = 240;
    const childH = 118;

    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(logicalW / 2, rootY + rootH);
    ctx.lineTo(logicalW / 2, 216);
    ctx.stroke();

    children.forEach((node, i) => {
      const cx = 28 + i * (childW + gap);
      const midX = cx + childW / 2;
      ctx.beginPath();
      ctx.moveTo(logicalW / 2, 216);
      ctx.lineTo(midX, 216);
      ctx.lineTo(midX, childY);
      ctx.stroke();
      drawNode(cx, childY, childW, childH, node.title, node.detail, false);
    });
  } else if (diagram.type === 'matrix') {
    const cols = 2;
    const gapX = 24;
    const gapY = 20;
    const cellW = (logicalW - 56 - gapX) / cols;
    const cellH = 118;
    nodes.forEach((node, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = 28 + col * (cellW + gapX);
      const y = 80 + row * (cellH + gapY);
      drawNode(x, y, cellW, cellH, node.title, node.detail, i === 0);
    });
  } else {
    const drawArrow = (x1: number, y1: number, x2: number, y2: number) => {
      ctx.strokeStyle = '#1E3A5F';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const head = 8;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fillStyle = '#1E3A5F';
      ctx.fill();
    };

    if (nodes.length <= 3) {
      const gap = 36;
      const boxW = (logicalW - 56 - gap * (nodes.length - 1)) / nodes.length;
      const boxH = 136;
      const y = 86;
      nodes.forEach((node, i) => {
        const x = 28 + i * (boxW + gap);
        drawNode(x, y, boxW, boxH, `${i + 1}. ${node.title}`, node.detail, i === nodes.length - 1);
        if (i < nodes.length - 1) {
          drawArrow(x + boxW + 4, y + boxH / 2, x + boxW + gap - 4, y + boxH / 2);
        }
      });
    } else {
      const firstRowCount = Math.ceil(nodes.length / 2);
      const secondRowCount = nodes.length - firstRowCount;
      const gap = 34;
      const boxH = 130;

      const w1 = (logicalW - 56 - gap * (firstRowCount - 1)) / firstRowCount;
      const y1 = 80;
      for (let i = 0; i < firstRowCount; i++) {
        const x = 28 + i * (w1 + gap);
        drawNode(x, y1, w1, boxH, `${i + 1}. ${nodes[i].title}`, nodes[i].detail, false);
        if (i < firstRowCount - 1) {
          drawArrow(x + w1 + 4, y1 + boxH / 2, x + w1 + gap - 4, y1 + boxH / 2);
        }
      }

      const w2 = (logicalW - 56 - gap * (secondRowCount - 1)) / secondRowCount;
      const y2 = 240;
      for (let j = 0; j < secondRowCount; j++) {
        const idx = firstRowCount + j;
        const x = 28 + j * (w2 + gap);
        drawNode(x, y2, w2, boxH, `${idx + 1}. ${nodes[idx].title}`, nodes[idx].detail, idx === nodes.length - 1);
        if (j < secondRowCount - 1) {
          drawArrow(x + w2 + 4, y2 + boxH / 2, x + w2 + gap - 4, y2 + boxH / 2);
        }
      }
      drawArrow(logicalW / 2, y1 + boxH + 4, logicalW / 2, y2 - 4);
    }
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return null;
  const arrayBuffer = await blob.arrayBuffer();
  const displayWidth = 580;
  const displayHeight = Math.round((logicalH / logicalW) * displayWidth);
  return {
    data: new Uint8Array(arrayBuffer),
    width: displayWidth,
    height: displayHeight,
  };
}

function buildStyledTable(headers: string[], rows: string[][], columnRatios?: number[]): Table {
  const colCount = Math.max(2, headers.length);
  const widths =
    columnRatios && columnRatios.length === colCount
      ? columnRatios.map((r) => Math.floor(CONTENT_WIDTH_TWIPS * r))
      : Array.from({ length: colCount }, () => Math.floor(CONTENT_WIDTH_TWIPS / colCount));

  const headerRow = new TableRow({
    tableHeader: true,
    children: headers.map(
      (header, cIdx) =>
        new TableCell({
          width: { size: widths[cIdx], type: WidthType.DXA },
          shading: { type: ShadingType.CLEAR, fill: COLOR_LAPIS },
          margins: { top: 110, bottom: 110, left: 130, right: 130 },
          borders: {
            top: { style: BorderStyle.SINGLE, size: 6, color: COLOR_LAPIS },
            bottom: { style: BorderStyle.SINGLE, size: 6, color: COLOR_LAPIS },
            left: { style: BorderStyle.NONE },
            right: { style: BorderStyle.NONE },
          },
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: header,
                  bold: true,
                  color: 'FFFFFF',
                  font: FONT_SANS,
                  size: 19,
                }),
              ],
            }),
          ],
        }),
    ),
  });

  const dataRows = rows.map(
    (row, rIdx) =>
      new TableRow({
        children: Array.from({ length: colCount }, (_, cIdx) => {
          const val = row[cIdx] ?? '';
          return new TableCell({
            width: { size: widths[cIdx], type: WidthType.DXA },
            shading: {
              type: ShadingType.CLEAR,
              fill: rIdx % 2 === 1 ? COLOR_TINT : 'FFFFFF',
            },
            margins: { top: 96, bottom: 96, left: 130, right: 130 },
            borders: {
              top: { style: BorderStyle.NONE },
              bottom: { style: BorderStyle.SINGLE, size: 4, color: COLOR_RULE },
              left: { style: BorderStyle.NONE },
              right: { style: BorderStyle.NONE },
            },
            children: [
              new Paragraph({
                spacing: { line: 280 },
                children: [
                  new TextRun({
                    text: val,
                    color: COLOR_INK,
                    font: FONT_SANS,
                    size: 18,
                    bold: cIdx === 0,
                  }),
                ],
              }),
            ],
          });
        }),
      }),
  );

  return new Table({
    width: { size: CONTENT_WIDTH_TWIPS, type: WidthType.DXA },
    columnWidths: widths,
    rows: [headerRow, ...dataRows],
  });
}

function buildCalloutBox(
  title: string,
  paragraphs: Paragraph[],
  fillColor: string,
  borderColor: string,
  topAccentOnly = false,
): Table {
  return new Table({
    width: { size: CONTENT_WIDTH_TWIPS, type: WidthType.DXA },
    columnWidths: [CONTENT_WIDTH_TWIPS],
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: CONTENT_WIDTH_TWIPS, type: WidthType.DXA },
            shading: { type: ShadingType.CLEAR, fill: fillColor },
            margins: { top: 140, bottom: 140, left: 200, right: 200 },
            borders: topAccentOnly
              ? {
                  top: { style: BorderStyle.SINGLE, size: 12, color: borderColor },
                  bottom: { style: BorderStyle.SINGLE, size: 4, color: COLOR_RULE },
                  left: { style: BorderStyle.NONE },
                  right: { style: BorderStyle.NONE },
                }
              : {
                  top: { style: BorderStyle.SINGLE, size: 4, color: borderColor },
                  bottom: { style: BorderStyle.SINGLE, size: 4, color: borderColor },
                  left: { style: BorderStyle.SINGLE, size: 4, color: borderColor },
                  right: { style: BorderStyle.SINGLE, size: 4, color: borderColor },
                },
            children: [
              new Paragraph({
                spacing: { after: 70 },
                children: [
                  new TextRun({
                    text: title,
                    bold: true,
                    color: borderColor === COLOR_WARN_BORDER ? '92400E' : COLOR_LAPIS,
                    font: FONT_SANS,
                    size: 18,
                  }),
                ],
              }),
              ...paragraphs,
            ],
          }),
        ],
      }),
    ],
  });
}

export async function generateBookDocx(book: BookRecord): Promise<Blob> {
  const children: Array<Paragraph | Table> = [];
  const formattedDate = new Date(book.createdAt).toLocaleDateString('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  // --- Cover Page ---
  children.push(
    new Paragraph({
      spacing: { before: 1700, after: 260 },
      border: {
        top: { style: BorderStyle.SINGLE, size: 16, color: COLOR_LAPIS, space: 18 },
      },
      children: [
        new TextRun({
          text: `${book.domain}  ·  ${book.scopeLabel}  ·  제${book.volumeNumber}권`,
          color: COLOR_LAPIS,
          font: FONT_SANS,
          size: 20,
          bold: true,
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 220, line: 540 },
      children: [
        new TextRun({
          text: book.title,
          font: FONT_SERIF,
          bold: true,
          color: COLOR_INK,
          size: 56,
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 560, line: 380 },
      children: [
        new TextRun({
          text: book.subtitle,
          font: FONT_SANS,
          color: COLOR_SECONDARY,
          size: 24,
        }),
      ],
    }),
  );

  if (book.hookQuestion.trim()) {
    children.push(
      buildCalloutBox(
        '이 책이 던지는 질문',
        [
          new Paragraph({
            spacing: { line: 340 },
            children: [
              new TextRun({
                text: `“${book.hookQuestion.trim()}”`,
                font: FONT_SERIF,
                italics: true,
                color: COLOR_INK,
                size: 24,
              }),
            ],
          }),
        ],
        COLOR_LAPIS_SOFT,
        COLOR_LAPIS,
        true,
      ),
    );
  }

  children.push(
    new Paragraph({
      spacing: { before: 2700, after: 120 },
      border: {
        top: { style: BorderStyle.SINGLE, size: 4, color: COLOR_RULE, space: 12 },
      },
      children: [
        new TextRun({
          text: `수록 단위 ${book.includedUnitIds.length}건  ·  출처 영상 ${book.sources.length}편  ·  본문 ${book.chapters.length}장  ·  편찬일 ${formattedDate}`,
          font: FONT_SANS,
          color: COLOR_SECONDARY,
          size: 19,
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 100 },
      children: [
        new TextRun({
          text: '구성 흐름: 개념 → 원인 → 방법 → 실천 순으로 배열했습니다. 본문 중 [추가] 표시는 이해를 돕기 위해 새로 보탠 비유·예시이며, 영상 간 의견 차이는 별도 박스로 분리했습니다.',
          font: FONT_SANS,
          color: COLOR_MUTED,
          size: 17,
        }),
      ],
    }),
    ...(book.remainingUnincludedCount > 0
      ? [
          new Paragraph({
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: `속권 안내: 토큰 예산 한도로 이번 권에 담지 못한 미수록 내용 단위 ${book.remainingUnincludedCount}건은 서재에 보존되어 다음 권에서 이어집니다.`,
                font: FONT_SANS,
                color: COLOR_LAPIS,
                bold: true,
                size: 17,
              }),
            ],
          }),
        ]
      : []),
    new Paragraph({ children: [new PageBreak()] }),
  );

  // --- Table of Contents ---
  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { before: 140, after: 240 },
      border: {
        bottom: { style: BorderStyle.SINGLE, size: 6, color: COLOR_RULE, space: 8 },
      },
      children: [
        new TextRun({
          text: '목차',
          font: FONT_SERIF,
          bold: true,
          color: COLOR_INK,
          size: 32,
        }),
      ],
    }),
  );

  for (const ch of book.chapters) {
    children.push(
      new Paragraph({
        spacing: { after: 110 },
        children: [
          new TextRun({
            text: `${String(ch.index).padStart(2, '0')}.  `,
            font: FONT_SANS,
            bold: true,
            color: COLOR_LAPIS,
            size: 20,
          }),
          new TextRun({
            text: `[${ch.stage}]  `,
            font: FONT_SANS,
            bold: true,
            color: COLOR_SECONDARY,
            size: 18,
          }),
          new TextRun({
            text: ch.chapterTitle || ch.subtopic,
            font: FONT_SANS,
            color: COLOR_INK,
            size: 21,
          }),
        ],
      }),
    );
  }

  if (book.actionItems.length > 0) {
    children.push(
      new Paragraph({
        spacing: { before: 80, after: 100 },
        children: [
          new TextRun({
            text: '부록 1.  ',
            font: FONT_SANS,
            bold: true,
            color: COLOR_LAPIS,
            size: 20,
          }),
          new TextRun({
            text: '실천 과제',
            font: FONT_SANS,
            color: COLOR_INK,
            size: 21,
          }),
        ],
      }),
    );
  }

  children.push(
    new Paragraph({
      spacing: { after: 260 },
      children: [
        new TextRun({
          text: book.actionItems.length > 0 ? '부록 2.  ' : '부록.  ',
          font: FONT_SANS,
          bold: true,
          color: COLOR_LAPIS,
          size: 20,
        }),
        new TextRun({
          text: '출처 및 시간대',
          font: FONT_SANS,
          color: COLOR_INK,
          size: 21,
        }),
      ],
    }),
  );

  if (book.preface.trim()) {
    children.push(
      new Paragraph({
        spacing: { before: 300, after: 140 },
        children: [
          new TextRun({
            text: '서문',
            font: FONT_SERIF,
            bold: true,
            color: COLOR_INK,
            size: 26,
          }),
        ],
      }),
    );

    const prefaceParts = book.preface
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const part of prefaceParts) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.JUSTIFIED,
          spacing: { after: 160, line: 360 },
          children: buildProseRuns(part),
        }),
      );
    }
  }

  children.push(new Paragraph({ children: [new PageBreak()] }));

  // --- Chapters ---
  for (let i = 0; i < book.chapters.length; i++) {
    const ch = book.chapters[i];

    children.push(
      new Paragraph({
        spacing: { before: i === 0 ? 60 : 360, after: 70 },
        children: [
          new TextRun({
            text: `제${ch.index}장  ·  ${STAGE_DESCRIPTOR[ch.stage]}`,
            font: FONT_SANS,
            bold: true,
            color: COLOR_LAPIS,
            size: 18,
          }),
        ],
      }),
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        spacing: { after: 180 },
        border: {
          bottom: { style: BorderStyle.SINGLE, size: 6, color: COLOR_RULE, space: 8 },
        },
        children: [
          new TextRun({
            text: ch.chapterTitle || ch.subtopic,
            font: FONT_SERIF,
            bold: true,
            color: COLOR_INK,
            size: 30,
          }),
        ],
      }),
    );

    if (ch.keyInsight?.trim()) {
      children.push(
        buildCalloutBox(
          '핵심 통찰',
          [
            new Paragraph({
              spacing: { line: 310 },
              children: [
                new TextRun({
                  text: ch.keyInsight.trim(),
                  bold: true,
                  color: COLOR_INK,
                  font: FONT_SERIF,
                  size: 20,
                }),
              ],
            }),
          ],
          COLOR_LAPIS_SOFT,
          COLOR_LAPIS,
          true,
        ),
        new Paragraph({ spacing: { after: 150 }, children: [] }),
      );
    }

    for (const para of ch.paragraphs) {
      const cleaned = para.trim();
      if (!cleaned) continue;
      children.push(
        new Paragraph({
          alignment: AlignmentType.JUSTIFIED,
          indent: { firstLine: 210 },
          spacing: { after: 170, line: 360 },
          children: buildProseRuns(cleaned),
        }),
      );
    }

    if (ch.conditionsNote?.trim()) {
      children.push(
        new Paragraph({ spacing: { before: 70, after: 60 }, children: [] }),
        buildCalloutBox(
          '적용 조건 및 예외 (원문 보존)',
          [
            new Paragraph({
              spacing: { line: 310 },
              children: [
                new TextRun({
                  text: ch.conditionsNote.trim(),
                  color: COLOR_INK,
                  font: FONT_SANS,
                  size: 19,
                }),
              ],
            }),
          ],
          COLOR_TINT,
          COLOR_LAPIS,
        ),
        new Paragraph({ spacing: { after: 140 }, children: [] }),
      );
    }

    if (ch.disagreements.length > 0) {
      const diffParas: Paragraph[] = [];
      for (const diff of ch.disagreements) {
        diffParas.push(
          new Paragraph({
            spacing: { before: 60, after: 60 },
            children: [
              new TextRun({
                text: `쟁점: ${diff.issue}`,
                bold: true,
                color: COLOR_INK,
                font: FONT_SANS,
                size: 19,
              }),
            ],
          }),
        );
        for (const pos of diff.positions) {
          diffParas.push(
            new Paragraph({
              spacing: { after: 60, line: 290 },
              indent: { left: 180 },
              children: [
                new TextRun({
                  text: `${pos.sourceLabel} (${pos.timeRange}): `,
                  bold: true,
                  color: COLOR_SECONDARY,
                  font: FONT_SANS,
                  size: 18,
                }),
                new TextRun({
                  text: pos.stance,
                  color: COLOR_INK,
                  font: FONT_SANS,
                  size: 18,
                }),
              ],
            }),
          );
        }
      }

      children.push(
        new Paragraph({ spacing: { before: 60, after: 60 }, children: [] }),
        buildCalloutBox('영상 간 관점 차이 (합치지 않고 분리 기록)', diffParas, COLOR_WARN_BG, COLOR_WARN_BORDER),
        new Paragraph({ spacing: { after: 140 }, children: [] }),
      );
    }

    if (ch.diagram) {
      const rendered = await renderDiagramToPng(ch.diagram, ch.stage);
      if (rendered) {
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 140, after: 80 },
            children: [
              new ImageRun({
                type: 'png',
                data: rendered.data,
                transformation: {
                  width: rendered.width,
                  height: rendered.height,
                },
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 200 },
            children: [
              new TextRun({
                text: `[도해 ${ch.index}] ${ch.diagram.caption}`,
                italics: true,
                color: COLOR_MUTED,
                font: FONT_SANS,
                size: 17,
              }),
            ],
          }),
        );
      }
    }

    if (ch.comparisonTable && ch.comparisonTable.headers.length >= 2 && ch.comparisonTable.rows.length > 0) {
      children.push(
        new Paragraph({
          spacing: { before: 120, after: 80 },
          children: [
            new TextRun({
              text: `[표 ${ch.index}] ${ch.comparisonTable.caption}`,
              bold: true,
              color: COLOR_SECONDARY,
              font: FONT_SANS,
              size: 18,
            }),
          ],
        }),
        buildStyledTable(ch.comparisonTable.headers, ch.comparisonTable.rows),
        new Paragraph({ spacing: { after: 200 }, children: [] }),
      );
    }

    if (ch.sourceRefs.length > 0) {
      const refRuns: Array<TextRun | ExternalHyperlink> = [
        new TextRun({
          text: '근거 영상: ',
          bold: true,
          color: COLOR_MUTED,
          font: FONT_SANS,
          size: 16,
        }),
      ];
      ch.sourceRefs.forEach((ref, idx) => {
        if (idx > 0) {
          refRuns.push(
            new TextRun({
              text: '  ·  ',
              color: COLOR_MUTED,
              font: FONT_SANS,
              size: 16,
            }),
          );
        }
        const label = `${ref.label || ref.videoId} (${ref.timeRange})`;
        if (isSafeHttpUrl(ref.url)) {
          refRuns.push(
            new ExternalHyperlink({
              link: ref.url,
              children: [
                new TextRun({
                  text: label,
                  color: COLOR_LAPIS,
                  underline: {},
                  font: FONT_SANS,
                  size: 16,
                }),
              ],
            }),
          );
        } else {
          refRuns.push(
            new TextRun({
              text: label,
              color: COLOR_SECONDARY,
              font: FONT_SANS,
              size: 16,
            }),
          );
        }
      });
      children.push(
        new Paragraph({
          spacing: { before: 60, after: 180 },
          children: refRuns,
        }),
      );
    }
  }

  // --- Action Items ---
  if (book.actionItems.length > 0) {
    children.push(
      new Paragraph({ children: [new PageBreak()] }),
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 80, after: 220 },
        border: {
          bottom: { style: BorderStyle.SINGLE, size: 6, color: COLOR_RULE, space: 8 },
        },
        children: [
          new TextRun({
            text: '실천 과제',
            font: FONT_SERIF,
            bold: true,
            color: COLOR_INK,
            size: 30,
          }),
        ],
      }),
      buildStyledTable(
        ['단계', '과제', '적용 조건', '실행 방법'],
        book.actionItems.map((item) => [item.stage, item.title, item.condition, item.practice]),
        [0.12, 0.24, 0.26, 0.38],
      ),
      new Paragraph({ spacing: { after: 240 }, children: [] }),
    );
  }

  // --- Sources ---
  children.push(
    new Paragraph({
      spacing: { before: 320, after: 180 },
      border: {
        bottom: { style: BorderStyle.SINGLE, size: 6, color: COLOR_RULE, space: 8 },
      },
      children: [
        new TextRun({
          text: '출처 및 시간대',
          font: FONT_SERIF,
          bold: true,
          color: COLOR_INK,
          size: 28,
        }),
      ],
    }),
  );

  for (let i = 0; i < book.sources.length; i++) {
    const src = book.sources[i];
    const lineRuns: Array<TextRun | ExternalHyperlink> = [
      new TextRun({
        text: `${i + 1}. ${src.title}  `,
        bold: true,
        color: COLOR_INK,
        font: FONT_SANS,
        size: 18,
      }),
    ];
    if (isSafeHttpUrl(src.url)) {
      lineRuns.push(
        new ExternalHyperlink({
          link: src.url,
          children: [
            new TextRun({
              text: src.url,
              color: COLOR_LAPIS,
              underline: {},
              font: FONT_SANS,
              size: 17,
            }),
          ],
        }),
      );
    }
    children.push(
      new Paragraph({
        spacing: { before: 60, after: 40 },
        children: lineRuns,
      }),
      new Paragraph({
        indent: { left: 260 },
        spacing: { after: 110 },
        children: [
          new TextRun({
            text: `시간대: ${src.timeRanges.length > 0 ? src.timeRanges.join(', ') : '전체'}`,
            color: COLOR_MUTED,
            font: FONT_SANS,
            size: 17,
          }),
        ],
      }),
    );
  }

  const doc = new Document({
    creator: '단행본 편찬실',
    title: book.title,
    description: book.subtitle,
    sections: [
      {
        properties: {
          titlePage: true,
          page: {
            size: {
              width: A4_WIDTH,
              height: A4_HEIGHT,
            },
            margin: {
              top: MARGIN_TOP,
              bottom: MARGIN_BOTTOM,
              left: MARGIN_LEFT,
              right: MARGIN_RIGHT,
            },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                border: {
                  bottom: { style: BorderStyle.SINGLE, size: 4, color: COLOR_RULE, space: 6 },
                },
                children: [
                  new TextRun({
                    text: `${book.domain} · ${book.scopeLabel} (제${book.volumeNumber}권)`,
                    color: COLOR_MUTED,
                    font: FONT_SANS,
                    size: 16,
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                border: {
                  top: { style: BorderStyle.SINGLE, size: 4, color: COLOR_RULE, space: 6 },
                },
                children: [
                  new TextRun({
                    children: [PageNumber.CURRENT, ' / ', PageNumber.TOTAL_PAGES],
                    color: COLOR_MUTED,
                    font: FONT_SANS,
                    size: 16,
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  return Packer.toBlob(doc);
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
