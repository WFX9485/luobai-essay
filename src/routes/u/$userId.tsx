import { Link, createFileRoute } from "@tanstack/react-router";

import { PostCard } from "@/components/post-card";
import { UserAvatar } from "@/components/user-avatar";
import { Button } from "@/components/ui/button";
import { useForum } from "@/lib/forum-store";

/** 公开的同学主页：站里任何人都能点开别人的头像看 ta 发过什么 */
export const Route = createFileRoute("/u/$userId")({
  head: () => ({ meta: [{ title: "同学主页 · 落白书屋" }] }),
  component: ProfilePage,
});

function ProfilePage() {
  const { userId } = Route.useParams();
  const { ready, getUser, posts, currentUser } = useForum();

  if (!ready) {
    return (
      <div className="mx-auto max-w-reading px-4 py-24 text-center text-muted-foreground">
        正在加载…
      </div>
    );
  }

  const user = getUser(userId);
  if (!user) {
    return (
      <div className="mx-auto max-w-reading px-4 py-24 text-center">
        <h1 className="font-display text-2xl font-bold">找不到这位同学</h1>
        <p className="mt-2 text-muted-foreground">
          可能账号已被删除，或者链接不对。
        </p>
        <Button asChild className="mt-6">
          <Link to="/">回到首页</Link>
        </Button>
      </div>
    );
  }

  const mine = posts
    .filter((p) => p.authorId === user.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const likesReceived = mine.reduce((n, p) => n + p.likedBy.length, 0);
  const isMe = currentUser?.id === user.id;

  return (
    <div className="mx-auto max-w-content px-4 py-10 sm:px-6">
      <section className="flex flex-col gap-6 rounded-xl border bg-card p-6 sm:flex-row sm:items-center">
        <UserAvatar user={user} className="size-16 text-2xl" />
        <div className="flex-1">
          <h1 className="font-display text-2xl font-bold">
            {user.name}
            {user.role === "teacher" && (
              <span className="ml-2 align-middle rounded bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">
                老师
              </span>
            )}
          </h1>
          {/* 登录只凭用户名、没有密码，别人的用户名不能露出来，否则等于把账号送人 */}
          {isMe && (
            <p className="text-sm text-muted-foreground">@{user.username}</p>
          )}
          <p className="mt-2 text-sm">
            {user.bio || "这个人很懒，还没有写简介。"}
          </p>
        </div>
        <dl className="flex gap-6 text-center">
          <div>
            <dt className="text-xs text-muted-foreground">发布</dt>
            <dd className="text-xl font-bold">{mine.length}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">获赞</dt>
            <dd className="text-xl font-bold">{likesReceived}</dd>
          </div>
        </dl>
        {isMe && (
          <Button asChild variant="outline">
            <Link to="/me">编辑资料</Link>
          </Button>
        )}
      </section>

      <h2 className="mt-8 font-display text-xl font-semibold">
        {user.name} 的发布
      </h2>
      {mine.length === 0 ? (
        <p className="py-16 text-center text-muted-foreground">
          还没有发布内容。
        </p>
      ) : (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {mine.map((p) => (
            <PostCard key={p.id} post={p} showBoard />
          ))}
        </div>
      )}
    </div>
  );
}
