import React, { useState } from "react";
import { Navigate } from "react-router-dom";
import { useSession } from "../context/AuthContext";
import Button from "./Button";
import EntryLayout from "./EntryLayout";
import Loading from "./Loading";

const Unreachable = () => {
  const { checkSession } = useSession();
  const [isTrying, setIsTrying] = useState(false);

  const tryAgain = async () => {
    setIsTrying(true);
    await checkSession();
    setIsTrying(false);
  };

  return (
    <EntryLayout title="Can't reach the server" intro={<p role="alert">Check your connection, then try again.</p>}>
      <Button onClick={tryAgain} isBusy={isTrying} className="w-full">Try again</Button>
    </EntryLayout>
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
