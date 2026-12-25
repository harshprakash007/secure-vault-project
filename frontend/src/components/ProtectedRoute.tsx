import React, { useState } from "react";
import { Navigate } from "react-router-dom";
import { useSession } from "../context/AuthContext";
import { usePageTitle } from "../hooks/usePageTitle";
import Button from "./Button";
import Loading from "./Loading";
import Wordmark from "./Wordmark";

const Unreachable = () => {
  usePageTitle("No connection");
  const { checkSession } = useSession();
  const [isTrying, setIsTrying] = useState(false);

  const tryAgain = async () => {
    setIsTrying(true);
    await checkSession();
    setIsTrying(false);
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-4 px-5">
      <p className="text-accent"><Wordmark /></p>
      <h1 className="text-3xl font-semibold">Can't reach the server</h1>
      <p role="alert" className="text-muted">Check your connection, then try again. Files you have stored are not affected.</p>
      <Button onClick={tryAgain} isBusy={isTrying}>Try again</Button>
    </main>
  );
};

const ProtectedRoute = ({ children }: { children: React.ReactNode }) => {
  const { status } = useSession();

  if (status === "checking") return <Loading />;
  if (status === "unreachable") return <Unreachable />;
  if (status === "signed-out") return <Navigate to="/auth/identify" replace />;
  return <>{children}</>;
};

export default ProtectedRoute;
