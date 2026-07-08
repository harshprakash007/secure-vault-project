import { useContext } from "react";
import { Navigate } from "react-router-dom";
import { SessionContext } from "../context/AuthContext";

const SecureGuard = ({ children }) => {
  const { activeProfile, isResolvingState } = useContext(SessionContext);

  if (isResolvingState) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-50 text-slate-500">
        Resolving security context...
      </div>
    );
  }

  if (!activeProfile) {
    return <Navigate to="/auth/identify" replace />;
  }

  return children;
};

export default SecureGuard;
