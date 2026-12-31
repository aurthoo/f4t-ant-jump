interface ParticipantProfileProps {
  id: string;
}

function profileUrl(type: "name" | "avatar", id: string): string {
  const url = new URL("https://www.free4talk.com/external-app-client.html");
  url.searchParams.set("type", type);
  url.searchParams.set("id", id);
  if (type === "name") {
    url.searchParams.set("fontSize", "13px");
    url.searchParams.set("fontWeight", "bold");
    url.searchParams.set("color", "#ffffff");
    url.searchParams.set("whiteSpace", "nowrap");
    url.searchParams.set("textOverflow", "ellipsis");
    url.searchParams.set("overflow", "hidden");
  }
  return url.toString();
}

export default function ParticipantProfile({ id }: ParticipantProfileProps) {
  if (!id) return null;

  return (
    <span className="participant-profile">
      <iframe
        className="participant-avatar"
        src={profileUrl("avatar", id)}
        title="Participant avatar"
        sandbox="allow-scripts allow-same-origin"
      />
      <iframe
        className="participant-name"
        src={profileUrl("name", id)}
        title="Participant name"
        sandbox="allow-scripts allow-same-origin"
      />
    </span>
  );
}
