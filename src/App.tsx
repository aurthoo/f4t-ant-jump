import { useEffect } from "react";
import "./App.css";
import Game from "./components/Game";

function App() {
  useEffect(() => {
    console.log("app initialized");
  }, []);
  return (
    <>
      <main>
        <Game />
      </main>
      <div className="footer">Made by Aurtho</div>
    </>
  );
}

export default App;
