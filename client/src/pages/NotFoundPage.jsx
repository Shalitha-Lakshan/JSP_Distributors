import { Link } from "react-router-dom";

const NotFoundPage = () => {
  const role = typeof window !== "undefined" ? localStorage.getItem("role") : null;
  const homePath =
    role === "admin"
      ? "/dashboard/admin"
      : role === "manager"
      ? "/dashboard/manager"
      : role === "rep"
      ? "/pos"
      : "/login";

  return (
    <section className="flex min-h-[60vh] items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl bg-white dark:bg-slate-800 p-8 shadow-lg text-center border border-slatewash dark:border-slate-700 space-y-4">
        <div className="text-4xl font-black text-clay">404</div>
        <h1 className="text-xl font-bold text-ink dark:text-slate-100">
          Page Not Found (පිටුව සොයාගත නොහැක)
        </h1>
        <p className="text-sm text-ink/60 dark:text-slate-400">
          The page you are looking for does not exist or has been moved.
        </p>
        <Link
          to={homePath}
          className="inline-block rounded-xl bg-ink dark:bg-clay px-5 py-2.5 text-sm font-bold text-sand dark:text-white hover:opacity-90 transition"
        >
          Go Back Home (මුල් පිටුවට)
        </Link>
      </div>
    </section>
  );
};

export default NotFoundPage;
