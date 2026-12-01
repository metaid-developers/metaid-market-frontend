import { useCallback, useEffect, useRef, useState } from "react";
import { MetaletWalletForBtc } from "@metaid/metaid";
import {
  IMetaletWalletForBtc,
  IBtcConnector,
  btcConnect,
} from "@metaid/metaid";
import { determineAddressInfo, formatSat } from "@/utils/utlis";
import { getFeeRate } from "@/utils/mempool";
import { curNetwork, getHostByNet } from "@/config";
import useIntervalAsync from "@/hooks/useIntervalAsync";
import { authChallenge, authLogin, authLogout, authTest, getBTCPrice } from "@/services/api";

export type Network = "mainnet" | "testnet";
type WalletName = "metalet";
const checkExtension = () => {
  if (!window.metaidwallet) {
    window.open(
      "https://chromewebstore.google.com/detail/metalet/lbjapbcmmceacocpimbpbidpgmlmoaao"
    );
    return false;
  }
  return true;
};
type AuthParams = { "X-Session": string };
type StoredAuthSession = {
  token: string;
  publicKey: string;
  expiresAt: number;
  network: Network;
};
const AUTH_SESSION_KEY = "authSession";
const AUTH_SESSION_LEEWAY_MS = 60_000;
const readStorage = (key: string) =>
  localStorage.getItem(key) ?? sessionStorage.getItem(key);
const writeStorage = (key: string, value: string) => {
  localStorage.setItem(key, value);
  sessionStorage.removeItem(key);
};
const clearStorage = (key: string) => {
  localStorage.removeItem(key);
  sessionStorage.removeItem(key);
};
const readAuthSession = (): StoredAuthSession | null => {
  try {
    const raw = sessionStorage.getItem(AUTH_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.token === "string" &&
      typeof parsed.publicKey === "string" &&
      typeof parsed.expiresAt === "number" &&
      (parsed.network === "mainnet" || parsed.network === "testnet")
    ) {
      return parsed;
    }
  } catch {
    // ignore malformed storage
  }
  return null;
};
const writeAuthSession = (session: StoredAuthSession) => {
  try {
    sessionStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore storage quota / private mode errors
  }
};
const clearAuthSession = () => {
  try {
    sessionStorage.removeItem(AUTH_SESSION_KEY);
  } catch {
    // ignore
  }
};
export default () => {
  const [walletName, setWalletName] = useState<WalletName>("metalet");
  const [addressType, setAddressType] = useState<string>();
  const [metaid, setMetaid] = useState<string>();
  const [btcAddress, setBTCAddress] = useState<string>();
  const [btcConnector, setBtcConnector] = useState<IBtcConnector>();
  const [network, setNetwork] = useState<Network>(curNetwork);
  const [connected, setConnected] = useState<boolean>(false);
  const [userBal, setUserBal] = useState<string>("0");
  const [avatar, setAvatar] = useState<string>("");
  const [userName, setUserName] = useState<string>();
  const [authParams, setAuthParams] = useState<AuthParams>();
  const [initializing, setInitializing] = useState<boolean>(true);

  const [feeRates, setFeeRates] = useState<
    {
      label: string;
      value: number;
      time: string;
      icon: string;
      activeIcon: string;
    }[]
  >([]);
  const [feeRate, setFeeRate] = useState<number>(0);
  const [btcPrice, setBtcPrice] = useState<number>(0);
  const [feeRateType, setFeeRateType] = useState<string>("");
  const [feeRateModalVisible, setFeeRateModelVisible] =
    useState<boolean>(false);
  const authRef = useRef<{ params?: AuthParams; publicKey?: string; expiresAt: number }>({
    expiresAt: 0,
  });
  const connectedRef = useRef<boolean>(false);
  connectedRef.current = connected;
  const sessionSeqRef = useRef<number>(0);
  const validatedTokenRef = useRef<string>("");
  const pendingAuthRef = useRef<Promise<AuthParams> | null>(null);
  const connectingRef = useRef<Promise<boolean> | null>(null);
  const initInFlightRef = useRef<Promise<void> | null>(null);

  const getStoredWalletParams = useCallback((): { address: string; pub: string } | null => {
    const raw = readStorage("walletParams");
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed.address === "string" &&
        parsed.address &&
        typeof parsed.pub === "string" &&
        parsed.pub
      ) {
        return parsed;
      }
    } catch {
      // ignore malformed storage
    }
    return null;
  }, []);

  const getValidCachedAuthSession = useCallback(
    (publicKey: string, now = Date.now()) => {
      if (
        authRef.current.params &&
        authRef.current.publicKey === publicKey &&
        authRef.current.expiresAt > now + AUTH_SESSION_LEEWAY_MS
      ) {
        return {
          params: authRef.current.params,
          expiresAt: authRef.current.expiresAt,
          fromStorage: false,
        };
      }
      const stored = readAuthSession();
      if (
        stored &&
        stored.network === curNetwork &&
        stored.publicKey === publicKey &&
        stored.expiresAt > now + AUTH_SESSION_LEEWAY_MS
      ) {
        return {
          params: { "X-Session": stored.token },
          expiresAt: stored.expiresAt,
          fromStorage: true,
        };
      }
      return null;
    },
    []
  );

  const createAuthParams = useCallback(async (publicKey: string) => {
    if (pendingAuthRef.current) {
      return pendingAuthRef.current;
    }
    const task = (async () => {
      const challengeRet = await authChallenge(curNetwork, publicKey);
      if (challengeRet.code !== 0) {
        throw new Error(challengeRet.message);
      }
      const signature = await window.metaidwallet.btc.signMessage(
        challengeRet.data.message
      );
      if ((signature as any).status) {
        throw new Error((signature as any).status);
      }
      const loginRet = await authLogin(curNetwork, {
        publicKey,
        signature: signature as unknown as string,
        nonce: challengeRet.data.nonce,
      });
      if (loginRet.code !== 0) {
        throw new Error(loginRet.message);
      }
      const params = { "X-Session": loginRet.data.token };
      authRef.current = {
        params,
        publicKey,
        expiresAt: loginRet.data.expiresAt,
      };
      validatedTokenRef.current = loginRet.data.token;
      writeAuthSession({
        token: loginRet.data.token,
        publicKey,
        expiresAt: loginRet.data.expiresAt,
        network: curNetwork,
      });
      setAuthParams(params);
      return params;
    })();
    pendingAuthRef.current = task;
    try {
      return await task;
    } finally {
      pendingAuthRef.current = null;
    }
  }, []);

  const disConnect = useCallback(async () => {
    sessionSeqRef.current += 1;
    const params = authRef.current.params;
    if (params) {
      void authLogout(curNetwork, params).catch(() => undefined);
    }
    authRef.current = { expiresAt: 0 };
    validatedTokenRef.current = "";
    clearAuthSession();
    setConnected(false);
    setBTCAddress("");
    setUserBal("");
    setBtcConnector(undefined);
    setAddressType(undefined);
    setAvatar("");
    setMetaid("");
    setUserName("");
    setAuthParams(undefined);
    clearStorage("walletParams");
    clearStorage("authParams");
  }, []);

  const verifyRestoredSession = useCallback(
    (
      publicKey: string,
      address: string,
      params: AuthParams,
      seq: number,
      interactive: boolean
    ) => {
      const token = params["X-Session"];
      if (!token || validatedTokenRef.current === token) return;
      validatedTokenRef.current = token;
      const handleInvalidSession = () => {
        authRef.current = { expiresAt: 0 };
        validatedTokenRef.current = "";
        clearAuthSession();
        if (!interactive) {
          if (sessionSeqRef.current === seq) {
            void disConnect();
          }
          return;
        }
        return createAuthParams(publicKey).catch(() => {
          if (sessionSeqRef.current === seq) {
            void disConnect();
          }
        });
      };
      void authTest(
        curNetwork,
        { address },
        { headers: params, skipErrorHandler: true }
      )
        .then((ret) => {
          if (sessionSeqRef.current !== seq) return;
          if (ret && ret.code !== 0) {
            return handleInvalidSession();
          }
        })
        .catch((err: any) => {
          if (sessionSeqRef.current !== seq) return;
          const status = err?.response?.status ?? err?.data?.status;
          if (status === 401 || status === 403) {
            void handleInvalidSession();
          } else {
            // Transient network error: keep current session and allow retry later
            validatedTokenRef.current = "";
          }
        });
    },
    [createAuthParams, disConnect]
  );

  const ensureAuthParams = useCallback(
    async (
      publicKey: string,
      address: string,
      seq: number,
      interactive: boolean
    ) => {
      const cached = getValidCachedAuthSession(publicKey);
      if (cached) {
        if (cached.fromStorage) {
          authRef.current = {
            params: cached.params,
            publicKey,
            expiresAt: cached.expiresAt,
          };
          setAuthParams(cached.params);
          verifyRestoredSession(publicKey, address, cached.params, seq, interactive);
        }
        return cached.params;
      }
      clearAuthSession();
      if (!interactive) {
        throw new Error("auth session expired");
      }
      return createAuthParams(publicKey);
    },
    [createAuthParams, getValidCachedAuthSession, verifyRestoredSession]
  );

  const hydrateWalletProfileAndBalance = useCallback(
    (wallet: IMetaletWalletForBtc, net: Network, seq: number) => {
      // Run user profile lookup (man.metaid.io) and UTXO balance fetch in parallel
      // without blocking the connected / usable wallet state.
      void btcConnect({ wallet, network: net })
        .then((_btcConnector: IBtcConnector) => {
          if (sessionSeqRef.current !== seq) return;
          setBtcConnector(_btcConnector);
          setAvatar(
            _btcConnector.user?.avatar
              ? `${getHostByNet(net)}${_btcConnector.user.avatar}`
              : ""
          );
          setMetaid(_btcConnector.user?.metaid ?? _btcConnector.metaid);
          setUserName(_btcConnector.user?.name);
        })
        .catch((err) => {
          console.log(err, "btcConnect");
        });

      void window.metaidwallet.btc
        .getUtxos()
        .then((utxos) => {
          if (sessionSeqRef.current !== seq) return;
          const bal = (utxos ?? []).reduce(
            (acc, cur) => {
              acc.total += cur.satoshis;
              return acc;
            },
            { total: 0 }
          );
          setUserBal(formatSat(bal.total));
        })
        .catch((err) => {
          console.log(err, "getBalance");
        });
    },
    []
  );

  const connect = async (): Promise<boolean> => {
    if (!checkExtension()) return false;
    if (connectingRef.current) return connectingRef.current;
    const task = (async (): Promise<boolean> => {
      setInitializing(true);
      try {
        const initialNet = await window.metaidwallet.getNetwork();
        let _net = initialNet?.network;
        const status = initialNet?.status;
        if (
          status === "locked" ||
          status === "no-wallets" ||
          status === "not-logged-in"
        ) {
          return false;
        }
        let _wallet: IMetaletWalletForBtc | undefined = undefined;
        if (status === "not-connected") {
          _wallet = await MetaletWalletForBtc.create();
          if (!_wallet?.address) return false;
          const afterConnectNet = await window.metaidwallet.getNetwork();
          if (
            afterConnectNet?.status === "locked" ||
            afterConnectNet?.status === "not-connected"
          ) {
            return false;
          }
          _net = afterConnectNet?.network;
        }
        if (_net !== curNetwork) {
          const ret = await window.metaidwallet.switchNetwork(
            curNetwork === "testnet" ? "testnet" : "livenet"
          );
          if (
            !ret ||
            ret.status === "canceled" ||
            ret.status === "locked" ||
            ret.status === "not-connected"
          ) {
            return false;
          }
          const switchedRes = await window.metaidwallet.getNetwork();
          if (switchedRes?.network !== curNetwork) {
            return false;
          }
        }
        if (_wallet === undefined) {
          _wallet = await MetaletWalletForBtc.create();
        }
        if (!_wallet?.address) return false;

        const publicKey = await window.metaidwallet.btc.getPublicKey();
        if (typeof publicKey !== "string" || !publicKey) return false;
        const seq = ++sessionSeqRef.current;
        try {
          await ensureAuthParams(publicKey, _wallet.address, seq, true);
        } catch (err) {
          console.log(err);
          return false;
        }
        if (sessionSeqRef.current !== seq) return false;

        const _walletParams = {
          address: _wallet.address,
          pub: publicKey,
        };
        writeStorage("walletParams", JSON.stringify(_walletParams));
        setNetwork(curNetwork);
        setConnected(true);
        setBTCAddress(_wallet.address);
        setAddressType(determineAddressInfo(_wallet.address).toUpperCase());
        hydrateWalletProfileAndBalance(_wallet, curNetwork, seq);
        return true;
      } catch (err) {
        console.log(err, "connect");
        return false;
      } finally {
        setInitializing(false);
      }
    })();
    connectingRef.current = task;
    try {
      return await task;
    } finally {
      if (connectingRef.current === task) {
        connectingRef.current = null;
      }
    }
  };

  const fetchFeeRate = useCallback(async () => {
    if (network) {
      const ret = await getFeeRate(network);
      setFeeRates(ret);

      setFeeRate((prev) => {
        if (prev === 0) {
          if (ret.length === 0) {
            return Number(localStorage.getItem("mk_lastFeeRate")) || 1;
          }
          return ret[1].value;
        }
        return prev;
      });
      setFeeRateType((prev) => {
        if (prev === "") {
          if (ret.length === 0) {
            return "Custom";
          }
          return ret[1].label;
        }
        return prev;
      });
    }
  }, [network]);

  const fetchBTCPrice = useCallback(async () => {
    const res = await getBTCPrice(network);
    const price = res.data.USD;
    if (!price) {
      setBtcPrice(0);
    } else {
      setBtcPrice(price);
    }
  }, [network]);

  const _setFeeRate = (_feeRate: number) => {
    localStorage.setItem("mk_lastFeeRate", _feeRate.toString());
    setFeeRate(_feeRate);
  };

  const init = useCallback(async () => {
    if (initInFlightRef.current) {
      return initInFlightRef.current;
    }
    const task = (async () => {
      try {
        const _walletParams = getStoredWalletParams();
        if (!_walletParams) {
          if (connectedRef.current || authRef.current.params) {
            void disConnect();
          }
          return;
        }
        // Never query window.metaidwallet during automatic init/polling unless
        // this tab has an unexpired cached auth session. Calling getNetwork()
        // or btc.getAddress() when Metalet is locked spawns unlock popups, and
        // falling back to btc.signMessage() would pop up without a user click.
        const cachedSession = getValidCachedAuthSession(_walletParams.pub);
        if (!cachedSession) {
          if (connectedRef.current || authRef.current.params) {
            void disConnect();
          }
          return;
        }
        if (walletName === "metalet" && window.metaidwallet) {
          const netRes = await window.metaidwallet.getNetwork();
          const _network = netRes?.network;
          if (_network !== curNetwork) {
            void disConnect();
            return;
          }
          setNetwork(_network);
          const _wallet = MetaletWalletForBtc.restore({
            ..._walletParams,
            internal: window.metaidwallet,
          });
          const [btcAddr, pubKey] = await Promise.all([
            window.metaidwallet.btc.getAddress(),
            window.metaidwallet.btc.getPublicKey(),
          ]);
          if (btcAddr !== _walletParams.address || pubKey !== _walletParams.pub) {
            void disConnect();
            return;
          }
          const seq = ++sessionSeqRef.current;
          try {
            await ensureAuthParams(pubKey, btcAddr, seq, false);
          } catch (err) {
            console.log(err);
            void disConnect();
            return;
          }
          if (sessionSeqRef.current !== seq) return;

          setConnected(true);
          setBTCAddress(_wallet.address);
          setAddressType(determineAddressInfo(_wallet.address).toUpperCase());
          setInitializing(false);
          hydrateWalletProfileAndBalance(_wallet, _network, seq);
          return;
        }
      } catch (err) {
        console.log(err, "init");
      } finally {
        setInitializing(false);
      }
    })();
    initInFlightRef.current = task;
    try {
      return await task;
    } finally {
      if (initInFlightRef.current === task) {
        initInFlightRef.current = null;
      }
    }
  }, [
    walletName,
    disConnect,
    ensureAuthParams,
    getStoredWalletParams,
    getValidCachedAuthSession,
    hydrateWalletProfileAndBalance,
  ]);

  useEffect(() => {
    const _walletParams = getStoredWalletParams();
    if (!_walletParams || !getValidCachedAuthSession(_walletParams.pub)) {
      setInitializing(false);
      return;
    }
    if (window.metaidwallet) {
      void init();
      return;
    }
    let attempts = 0;
    const maxAttempts = 15;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (window.metaidwallet) {
        window.clearInterval(timer);
        void init();
      } else if (attempts >= maxAttempts) {
        window.clearInterval(timer);
        setInitializing(false);
      }
    }, 100);
    return () => {
      window.clearInterval(timer);
    };
  }, [init, getStoredWalletParams, getValidCachedAuthSession]);

  useEffect(() => {
    const handleAccountChange = (newAccount: any) => {
      disConnect();
    };
    const handleNetChange = (network: string) => {
      disConnect();
    };
    if (walletName === "metalet" && window.metaidwallet && connected) {
      window.metaidwallet.on("accountsChanged", handleAccountChange);
      window.metaidwallet.on("networkChanged", handleNetChange);
    }

    return () => {
      if (walletName === "metalet" && window.metaidwallet && connected) {
        window.metaidwallet.removeListener(
          "accountsChanged",
          handleAccountChange
        );
        window.metaidwallet.removeListener("networkChanged", handleNetChange);
      }
    };
  }, [walletName, connected, disConnect]);

  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    let timer: number | undefined;
    const schedule = () => {
      if (cancelled) return;
      timer = window.setTimeout(async () => {
        if (cancelled) return;
        if (document.visibilityState !== "hidden") {
          await init();
        }
        schedule();
      }, 60000);
    };
    schedule();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [connected, init]);

  const updateWalletInfo = init;
  const updateFeeRate = useIntervalAsync(fetchFeeRate, 60000);
  const updateBTCPrice = useIntervalAsync(fetchBTCPrice, 60000);

  return {
    btcAddress,
    network,
    connected,
    connect,
    userBal,
    addressType,
    disConnect,
    metaid,
    btcConnector,
    avatar,
    userName,
    feeRates,
    authParams,
    updateWalletInfo,
    updateFeeRate,
    init,
    initializing,
    setFeeRate: _setFeeRate,
    feeRate,
    feeRateType,
    setFeeRateType,
    setFeeRateModelVisible,
    feeRateModalVisible,
    btcPrice,
  };
};
