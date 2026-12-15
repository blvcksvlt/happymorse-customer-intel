import UsersScreen from "@/components/users-screen";

export default async function Page({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <UsersScreen userId={userId} />;
}
