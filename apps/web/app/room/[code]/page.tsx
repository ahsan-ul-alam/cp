import { Suspense } from "react";
import { notFound } from "next/navigation";
import { ROOM_CODE_REGEX } from "@chor-police/shared";
import { LoadingScreen } from "@/components/loading-screen";
import { OnlineRoom } from "@/components/online/online-room";

export const metadata = { title: "Room" };

async function RoomLoader({ params }: { params: PageProps<"/room/[code]">["params"] }) {
  const { code } = await params;
  const normalized = decodeURIComponent(code).toUpperCase();
  if (!ROOM_CODE_REGEX.test(normalized)) notFound();
  return <OnlineRoom code={normalized} />;
}

export default function RoomPage(props: PageProps<"/room/[code]">) {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <RoomLoader params={props.params} />
    </Suspense>
  );
}
