import type { StudioApi } from '../api/client.js';

/** The real home arrives in Task 20; this keeps the route honest until then. */
export function Home({ client }: { client: StudioApi }) {
  void client;
  return (
    <main className="home">
      <h1 className="home__title">Projects</h1>
      <p className="home__empty">Your films will appear here.</p>
    </main>
  );
}
