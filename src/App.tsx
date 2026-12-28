/* eslint-disable @typescript-eslint/no-explicit-any */
import "./App.css";
import Game from "./components/Game";

function App() {
  // useEffect(() => {
  //   console.log("App useEffect");
  //   // Free4Talk integration
  //   const free4Talk = window.Free4Talk();

  //   const unregister = () => {
  //     window.removeEventListener("free4talk:me", onMe);
  //     window.removeEventListener(
  //       "free4talk:participant-list",
  //       onParticipantList,
  //     );
  //     window.removeEventListener("free4talk:display-mode", onDisplayMode);
  //     window.removeEventListener("free4talk:ready", onReady);
  //     window.removeEventListener("free4talk:message", onMessage);
  //   };

  //   const onMe = (event: any) => {
  //     const { from, data: me } = event.detail;
  //     console.info("FROM", from, "me", me);
  //     const meElement = document.querySelector("#ant-me");
  //     if (meElement) {
  //       meElement.textContent = JSON.stringify(me);
  //     }
  //   };

  //   const onParticipantList = (event: any) => {
  //     const { from, data: participantList } = event.detail;
  //     console.info("FROM", from, "participantList", participantList);
  //     const participantListElement = document.querySelector(
  //       "#ant-participant-list",
  //     );
  //     if (participantListElement) {
  //       participantListElement.textContent = JSON.stringify(participantList);
  //     }
  //   };

  //   const onDisplayMode = (event: any) => {
  //     const { from, data: displayMode } = event.detail;
  //     console.info("FROM", from, "display-mode", displayMode);
  //     const displayModeElement = document.querySelector("#ant-display-mode");
  //     if (displayModeElement) {
  //       displayModeElement.textContent = displayMode;
  //     }
  //   };

  //   const onReady = (event: any) => {
  //     console.info("FREE4TALK READY", event.detail);
  //     free4Talk.sendReady();
  //   };

  //   const onMessage = (event: any) => {
  //     const { from, data: message } = event.detail;
  //     console.info("MESSAGE from", from, ":", message);
  //   };

  //   window.addEventListener("free4talk:me", onMe);
  //   window.addEventListener("free4talk:participant-list", onParticipantList);
  //   window.addEventListener("free4talk:display-mode", onDisplayMode);
  //   window.addEventListener("free4talk:ready", onReady);
  //   window.addEventListener("free4talk:message", onMessage);

  //   // Send ready after a short delay to allow Free4Talk to initialize
  //   const timeoutId = setTimeout(() => {
  //     free4Talk.sendReady();
  //   }, 1000);

  //   return () => {
  //     clearTimeout(timeoutId);
  //     unregister();
  //   };
  // }, []);

  return (
    <>
      <main>
        <Game />
      </main>
      <div className="footer">Made by Aurtho</div>
      {/* <div id="ant-me"></div>
      <div id="ant-participant-list"></div>
      <div id="ant-display-mode"></div> */}
    </>
  );
}

export default App;
