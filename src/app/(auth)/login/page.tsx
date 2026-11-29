import { Card, CardBody } from "@/components/ui/card";
import { LogoMark } from "@/components/ui/icons";
import { safeNextPath } from "@/lib/auth";
import { LoginForm } from "./login-form";

export default async function LoginPage(props: PageProps<"/login">) {
  const { next } = await props.searchParams;

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-16">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <LogoMark />
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-ink">Log in to Social Listening</h1>
            <p className="mt-1 text-ink-muted">Your name is recorded with every review action.</p>
          </div>
        </div>
        <Card className="shadow-raised">
          <CardBody className="p-5">
            <LoginForm next={safeNextPath(next)} />
          </CardBody>
        </Card>
      </div>
    </main>
  );
}
