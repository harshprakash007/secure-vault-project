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
      <div className="flex flex-col items-center justify-center min-h-screen bg-slate-950 gap-4">
      <div className="w-10 h-10 border-2 border-slate-700 border-t-cyan-400 rounded-full animate-spin"></div>
      <p className="text-xs font-bold tracking-widest uppercase text-slate-500">Verifying session...</p>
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
