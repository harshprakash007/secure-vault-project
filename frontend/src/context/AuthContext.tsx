import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { AxiosError } from "axios";
import toast from "react-hot-toast";
import { useNavigate } from "react-router-dom";
import networkClient, { setSessionEndedHandler } from "../api/axios";

export type SessionStatus = "checking" | "signed-in" | "signed-out" | "unreachable";

export interface SessionContextValue {
  status: SessionStatus;
  checkSession: () => Promise<void>;
  establishSession: () => void;
  destroySession: () => Promise<void>;
  forgetSession: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export const SessionProvider = ({ children }: { children: ReactNode }) => {
  const [status, setStatus] = useState<SessionStatus>("checking");
  const navigate = useNavigate();

  const checkSession = useCallback(async () => {
    let answer: SessionStatus;
    try {
      await networkClient.post("/identity/renew");
      answer = "signed-in";
    } catch (fault) {
      answer = (fault as AxiosError).response?.status === 401 ? "signed-out" : "unreachable";
    }
    // Someone may have signed in while this answer was on its way. It is then out of date.
    setStatus((current) => (current === "signed-in" ? current : answer));
  }, []);

  useEffect(() => {
    setSessionEndedHandler(() => setStatus("signed-out"));
    void checkSession();
  }, [checkSession]);

  const establishSession = () => {
    setStatus("signed-in");
    navigate("/workspace");
  };

  const forgetSession = () => {
    setStatus("signed-out");
    navigate("/auth/identify");
  };

  const destroySession = async () => {
    try {
      await networkClient.post("/identity/terminate");
      forgetSession();
    } catch (terminationFault) {
      console.error("Session destruction failed:", terminationFault);
      toast.error("Could not sign out. Please check your connection and try again.");
    }
  };

  return (
    <SessionContext.Provider value={{ status, checkSession, establishSession, destroySession, forgetSession }}>
      {children}
    </SessionContext.Provider>
  );
};

export const useSession = (): SessionContextValue => {
  const context = useContext(SessionContext);
  if (!context) {
    throw new Error("useSession must be used within a SessionProvider");
  }
  return context;
};
