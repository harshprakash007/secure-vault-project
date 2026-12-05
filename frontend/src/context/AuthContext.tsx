import React, { createContext, useState, useEffect, ReactNode, useContext } from "react";
import networkClient from "../api/axios";
import { useNavigate } from "react-router-dom";

// 1. Define the shape of the user profile state
export interface ProfilePayload {
  isAuthenticated: boolean;
  // Sent by POST /identity/finalize; absent after a silent renewal on page load
  identifier?: string;
  claim?: string;
}

// 2. Define the shape of the context value exposed to consumers
export interface SessionContextValue {
  activeProfile: ProfilePayload | null;
  establishSession: (profilePayload: ProfilePayload) => void;
  destroySession: () => Promise<void>;
  isResolvingState: boolean;
}

// 3. Create context with the appropriate type
export const SessionContext = createContext<SessionContextValue | null>(null);

// 4. Define props for the provider component
interface SessionProviderProps {
  children: ReactNode;
}

export const SessionProvider = ({ children }: SessionProviderProps) => {
  const [activeProfile, setActiveProfile] = useState<ProfilePayload | null>(null);
  const [isResolvingState, setIsResolvingState] = useState<boolean>(true);
  const navigate = useNavigate();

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

  const establishSession = (profilePayload: ProfilePayload) => {
    setActiveProfile(profilePayload);
    navigate("/workspace");
  };

  const destroySession = async () => {
    try {
      await networkClient.post("/identity/terminate");
      setActiveProfile(null);
      navigate("/auth/identify");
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

// 5. THE MISSING PIECE: The custom hook that the other components are looking for!
export const useSession = (): SessionContextValue => {
  const context = useContext(SessionContext);
  if (!context) {
    throw new Error("useSession must be used within a SessionProvider");
  }
  return context;
};
