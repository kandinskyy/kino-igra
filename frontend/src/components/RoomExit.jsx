import { LogOut } from "lucide-react";
import { useGame } from "../GameContext";
import "./room-exit.css";

export default function RoomExit() {
  const { gameState, leaveGame, showConfirm } = useGame();
  if (!gameState) return null;

  async function exitRoom() {
    const confirmed = await showConfirm(
      "Выйти из комнаты и вернуться в главное меню?",
      { title: "Выйти из комнаты", confirmText: "Выйти" },
    );
    if (confirmed) leaveGame();
  }

  return (
    <button className="room-exit" type="button" onClick={exitRoom} aria-label="Выйти из комнаты" title="Выйти из комнаты">
      <LogOut aria-hidden="true" />
      <span>Выйти</span>
    </button>
  );
}
