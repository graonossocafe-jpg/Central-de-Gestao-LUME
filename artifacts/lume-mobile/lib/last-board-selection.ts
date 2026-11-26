import AsyncStorage from "@react-native-async-storage/async-storage";

const STORAGE_KEY = "@lume/mobile/last-board-selection:v1";

export type BoardSelection = {
  roomId: string;
  boardId: string;
};

type StoredBoardSelection = BoardSelection & {
  version: 1;
  userId: string;
};

export async function readLastBoardSelection(userId: string): Promise<BoardSelection | null> {
  const raw = await AsyncStorage.getItem(STORAGE_KEY);
  if (!raw) return null;

  try {
    const stored = JSON.parse(raw) as Partial<StoredBoardSelection>;
    if (
      stored.version === 1 &&
      stored.userId === userId &&
      typeof stored.roomId === "string" &&
      typeof stored.boardId === "string"
    ) {
      return { roomId: stored.roomId, boardId: stored.boardId };
    }
  } catch {
    // A malformed local preference should not prevent opening the board list.
  }

  await AsyncStorage.removeItem(STORAGE_KEY);
  return null;
}

export function saveLastBoardSelection(userId: string, selection: BoardSelection) {
  const stored: StoredBoardSelection = { version: 1, userId, ...selection };
  return AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
}

export function clearLastBoardSelection() {
  return AsyncStorage.removeItem(STORAGE_KEY);
}
