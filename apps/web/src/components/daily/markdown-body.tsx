import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@nocoo/basalt/components/table';
import type { Components } from 'react-markdown';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { cn } from '@/lib/utils';

const components: Components = {
  a: ({ href, children, ...props }) => (
    <a href={href} target="_blank" rel="noreferrer noopener" {...props}>
      {children}
    </a>
  ),
  table: ({ children, node: _node, ...props }) => (
    <div className="daily-md-table-wrap">
      <Table {...props}>{children}</Table>
    </div>
  ),
  thead: ({ children, node: _node, ...props }) => <TableHeader {...props}>{children}</TableHeader>,
  tbody: ({ children, node: _node, ...props }) => <TableBody {...props}>{children}</TableBody>,
  tr: ({ children, node: _node, ...props }) => <TableRow {...props}>{children}</TableRow>,
  th: ({ children, node: _node, ...props }) => <TableHead {...props}>{children}</TableHead>,
  td: ({ children, node: _node, ...props }) => <TableCell {...props}>{children}</TableCell>,
};

export function MarkdownBody({ markdown, className }: { markdown: string; className?: string }) {
  if (!markdown.trim()) return null;
  return (
    <div className={cn('daily-md', className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
