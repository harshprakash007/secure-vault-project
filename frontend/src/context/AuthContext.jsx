import { createContext, useState, useEffect } from "react";
import networkClient from "../api/axios";
import { useNavigate } from "react-router-dom";

export const SessionContext = createContext(null);

export const SessionProvider = ({ children }) => {
  const [activeProfile, setActiveProfile] = useState(null);
  const [isResolvingState, setIsResolvingState] = useState(true);
  const navigationController = useNavigate();

  useEffect(() => {
    const resolveInitialState = async () => {
      try {
        await networkClient.post("/identity/renew");
        setActiveProfile({ isAuthenticated: true });
      } catch (stateFault) {
        setActiveProfile(null);
      } finally {
        setIsResolvingState(false);
      }
    };
    resolveInitialState();
  }, []);

  const establishSession = (profilePayload) => {
    setActiveProfile(profilePayload);
    navigationController("/workspace");
  };

  const destroySession = async () => {
    try {
      await networkClient.post("/identity/terminate");
      setActiveProfile(null);
      navigationController("/auth/identify");
    } catch (terminationFault) {
      console.error("Session destruction failed:", terminationFault);
    }
  };

  return (
    <SessionContext.Provider
      value={{
        activeProfile,
        establishSession,
        destroySession,
        isResolvingState,
      }}
    >
      {!isResolvingState && children}
    </SessionContext.Provider>
  );
};
