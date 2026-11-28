import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ROOM_CODE_REGEX } from "@chor-police/shared";
import { RoomDetailView } from "@/components/admin/screens/rooms";

export const metadata = { title: "Room" };

type Params = Promise<{ code: string }>;

async function Loader({ params }: { params: Params }) {
  const code = decodeURIComponent((await params).code).toUpperCase();
  if (!ROOM_CODE_REGEX.test(code)) notFound();
  return (
    <>
      <div className="mb-4 text-[12.5px]">
        <Link href="/admin/rooms" className="text-(--a-accent) hover:underline">← Live rooms</Link>
      </div>
      <h1 className="mb-4 text-[20px] font-semibold">
        Room <span className="font-mono">{code}</span>
      </h1>
      <RoomDetailView code={code} />
    </>
  );
}

export default function AdminRoomPage(props: { params: Params }) {
  return (
    <Suspense fallback={null}>
      <Loader params={props.params} />
    </Suspense>
  );
}
