import { requireOwnerSession, signIn } from '@/lib/auth';
import { DashboardShell } from '@/components/dashboard-shell';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const owner = await requireOwnerSession();

  if (!owner) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-zinc-900 p-8 text-center">
          <h1 className="text-2xl font-semibold tracking-tight">BranchTrack</h1>
          <p className="mt-2 text-sm text-zinc-400">
            Private job application tracker. Sign in with your owner Google account to connect
            Gmail and view your analytics.
          </p>
          <form
            action={async () => {
              'use server';
              await signIn('google');
            }}
            className="mt-6"
          >
            <button
              type="submit"
              className="w-full rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-medium text-zinc-950 hover:bg-emerald-400"
            >
              Sign in with Google
            </button>
          </form>
        </div>
      </main>
    );
  }

  return <DashboardShell ownerEmail={owner.email} />;
}
