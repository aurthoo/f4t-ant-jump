import { create } from "zustand";

export interface Free4TalkParticipant {
  id: string;
  role: "OWNER" | "GUEST";
}

export type Free4TalkDisplayMode = "NORMAL" | "MINIMIZED";

interface Free4TalkStore {
  me: Free4TalkParticipant | null;
  participantList: Free4TalkParticipant[];
  displayMode: Free4TalkDisplayMode | null;
  isReady: boolean;
  setMe: (me: Free4TalkParticipant | null) => void;
  setParticipantList: (participantList: Free4TalkParticipant[]) => void;
  setDisplayMode: (displayMode: Free4TalkDisplayMode | null) => void;
  setReady: (isReady: boolean) => void;
}

export const useFree4TalkStore = create<Free4TalkStore>()((set) => ({
  me: null,
  participantList: [],
  displayMode: null,
  isReady: false,
  setMe: (me) => set({ me }),
  setParticipantList: (participantList) => set({ participantList }),
  setDisplayMode: (displayMode) => set({ displayMode }),
  setReady: (isReady) => set({ isReady }),
}));
