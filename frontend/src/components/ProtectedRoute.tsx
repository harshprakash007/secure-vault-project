import React from "react";
import { Navigate } from "react-router-dom";
import { useSession } from "../context/AuthContext";

interface ProtectedRouteProps {
  children: React.ReactNode;
}

const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children }) => {
  // Using our custom typed hook instead of useContext directly
  const { activeProfile, isResolvingState } = useSession();

  if (isResolvingState) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-950 text-slate-400">
      Checking authentication...
      </div>
    );
  }

  if (!activeProfile) {
    return <Navigate to="/auth/identify" replace />;
  }

  // ReactNode can be rendered directly
  return <>{children}</>;
};

export default ProtectedRoute;
