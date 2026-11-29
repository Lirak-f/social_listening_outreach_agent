import { FetchFresh } from "./fetch-fresh";

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-12">
      <h1 className="text-2xl font-semibold">Social Listening Outreach</h1>
      <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
        Find public posts about life moments. A person reviews every message. Nothing is sent
        automatically.
      </p>
      <FetchFresh />
    </main>
  );
}
