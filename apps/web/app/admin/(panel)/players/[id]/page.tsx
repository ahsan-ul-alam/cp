import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PlayerDetailScreen } from "@/components/admin/screens/player-detail";

export const metadata = { title: "Player" };

type Params = Promise<{ id: string }>;

async function Loader({ params }: { params: Params }) {
  const id = decodeURIComponent((await params).id);
  if (!/^g_[A-Za-z0-9_-]{16,40}$/.test(id)) notFound();
  return (
    <>
      <div className="mb-4 text-[12.5px]">
        <Link href="/admin/players" className="text-(--a-accent) hover:underline">← Players</Link>
      </div>
      <PlayerDetailScreen id={id} />
    </>
  );
}

export default function AdminPlayerPage(props: { params: Params }) {
  return (
    <Suspense fallback={null}>
      <Loader params={props.params} />
    </Suspense>
  );
}
