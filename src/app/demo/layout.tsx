import { WorkspaceFrame } from '@/components/workspace-frame';
export const metadata = { title: { default: 'Fictional patient demo', template: '%s | AMAR Connect' } };
export default function DemoLayout({ children }: { children: React.ReactNode }) {
  return <WorkspaceFrame preview>{children}</WorkspaceFrame>;
}
