"use client";

import React, { createContext, useContext, useState } from "react";

export interface WalletContextType {
  address: string | null;
  setAddress: (address: string | null) => void;
  connect: (address?: string) => void;
  disconnect: () => void;
}

const WalletContext = createContext<WalletContextType>({
  address: null,
  setAddress: () => {},
  connect: () => {},
  disconnect: () => {},
});

export const WalletProvider: React.FC<{
  children: React.ReactNode;
  initialAddress?: string | null;
}> = ({ children, initialAddress = null }) => {
  const [address, setAddress] = useState<string | null>(initialAddress);

  const connect = (newAddress?: string) => {
    if (newAddress) {
      setAddress(newAddress);
    }
  };

  const disconnect = () => {
    setAddress(null);
  };

  return (
    <WalletContext.Provider
      value={{ address, setAddress, connect, disconnect }}
    >
      {children}
    </WalletContext.Provider>
  );
};

export function useWallet(): WalletContextType {
  return useContext(WalletContext);
}
