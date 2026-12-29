import "@fontsource-variable/geist";
import "./globals.css";
export const metadata = {
  title: "DeployForge · Project workspace",
  description: "Organize your GitHub repositories and project settings.",
};
export default function Root({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
