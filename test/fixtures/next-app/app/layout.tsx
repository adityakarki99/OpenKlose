import './globals.css';
import Providers from '@/components/Providers';

// The app's own chrome: none of it belongs on a card.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header data-app-header>App header</header>
        <Providers>
          <main className="shell">
            <nav data-app-nav>App nav</nav>
            {children}
          </main>
        </Providers>
      </body>
    </html>
  );
}
