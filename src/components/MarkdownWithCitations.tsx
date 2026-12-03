import React from 'react';
import type { Citation } from '../types/notebook';
import { parseInlineCitations } from '../utils/promptBuilder';
import { CitationPopover } from './CitationPopover';

interface MarkdownWithCitationsProps {
  content: string;
  citations: Citation[];
  onSelectCitation: (citation: Citation) => void;
}

/**
 * Renders inline bold (**text**), italic (*text*), inline code (`code`), and
 * interactive [N] citation buttons safely using React nodes only.
 */
function renderFormattedInline(
  text: string,
  citationMap: Map<number, Citation>,
  onSelectCitation: (citation: Citation) => void,
  keyPrefix: string
): React.ReactNode[] {
  const citationSegments = parseInlineCitations(text);
  const output: React.ReactNode[] = [];

  citationSegments.forEach((segment, segIdx) => {
    if (segment.type === 'citation') {
      output.push(
        <CitationPopover
          key={`${keyPrefix}-cit-${segIdx}-${segment.index}`}
          index={segment.index}
          citation={citationMap.get(segment.index)}
          onSelectCitation={onSelectCitation}
        />
      );
      return;
    }

    // Parse inline **bold**, `code`, and *italic*
    const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
    const parts = segment.value.split(tokenRegex);
    parts.forEach((part, pIdx) => {
      if (!part) return;
      const key = `${keyPrefix}-t-${segIdx}-${pIdx}`;
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        output.push(
          <strong key={key} className="font-semibold text-slate-900">
            {part.slice(2, -2)}
          </strong>
        );
      } else if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        output.push(
          <code
            key={key}
            className="font-mono text-[0.875em] px-1.5 py-0.5 rounded bg-slate-100 text-slate-800"
          >
            {part.slice(1, -1)}
          </code>
        );
      } else if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
        output.push(
          <em key={key} className="italic">
            {part.slice(1, -1)}
          </em>
        );
      } else {
        output.push(<React.Fragment key={key}>{part}</React.Fragment>);
      }
    });
  });

  return output;
}

export function MarkdownWithCitations({
  content,
  citations,
  onSelectCitation,
}: MarkdownWithCitationsProps) {
  const citationMap = new Map<number, Citation>();
  for (const c of citations) {
    if (!citationMap.has(c.index)) {
      citationMap.set(c.index, c);
    }
  }

  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trimEnd();

    if (!line.trim()) {
      i++;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2];
      const headingClass =
        level === 1
          ? 'text-lg font-semibold text-slate-900 mt-4 mb-2'
          : level === 2
            ? 'text-base font-semibold text-slate-900 mt-4 mb-1.5'
            : 'text-[15px] font-semibold text-slate-900 mt-3 mb-1';
      blocks.push(
        <h4 key={`h-${i}`} className={headingClass}>
          {renderFormattedInline(headingText, citationMap, onSelectCitation, `h-${i}`)}
        </h4>
      );
      i++;
      continue;
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul
          key={`ul-${startIdx}`}
          className="list-disc pl-5 space-y-1.5 my-2.5 text-[15px] leading-relaxed text-slate-800"
        >
          {items.map((item, idx) => (
            <li key={`li-${startIdx}-${idx}`}>
              {renderFormattedInline(item, citationMap, onSelectCitation, `ul-${startIdx}-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
        i++;
      }
      blocks.push(
        <ol
          key={`ol-${startIdx}`}
          className="list-decimal pl-5 space-y-1.5 my-2.5 text-[15px] leading-relaxed text-slate-800"
        >
          {items.map((item, idx) => (
            <li key={`oli-${startIdx}-${idx}`}>
              {renderFormattedInline(item, citationMap, onSelectCitation, `ol-${startIdx}-${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote
          key={`bq-${startIdx}`}
          className="my-3 px-4 py-2.5 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-700 leading-relaxed"
        >
          {renderFormattedInline(
            quoteLines.join(' '),
            citationMap,
            onSelectCitation,
            `bq-${startIdx}`
          )}
        </blockquote>
      );
      continue;
    }

    // Regular paragraph (group contiguous plain lines)
    const paraLines: string[] = [line];
    const startIdx = i;
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^>\s?/.test(lines[i])
    ) {
      paraLines.push(lines[i].trimEnd());
      i++;
    }

    blocks.push(
      <p
        key={`p-${startIdx}`}
        className="text-[15px] leading-[1.68] text-slate-800 my-2.5 first:mt-0 last:mb-0"
      >
        {renderFormattedInline(
          paraLines.join(' '),
          citationMap,
          onSelectCitation,
          `p-${startIdx}`
        )}
      </p>
    );
  }

  return <div className="space-y-1">{blocks}</div>;
}
