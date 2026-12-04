import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'BranchTrack — Job Application Tracker',
  description: 'Personal job application tracker with branch analytics & automation',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body
        className="min-h-screen bg-zinc-950 text-zinc-100 antialiased"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
