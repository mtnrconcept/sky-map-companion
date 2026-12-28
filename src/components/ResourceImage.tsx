import { RESOURCE_PICTURES, type PictureName } from "@/data/resource-pictures";
import { cn } from "@/lib/utils";

/** Photo d'une carte de la page Ressources, avec le crédit que demande sa licence. */
export function ResourceImage({ name, className }: { name: PictureName; className?: string }) {
  const { src, page, credit } = RESOURCE_PICTURES[name];
  return (
    <div className={cn("relative overflow-hidden bg-muted/40", className)}>
      <img
        src={src}
        alt=""
        width={640}
        height={360}
        loading="lazy"
        className="size-full object-cover transition-transform duration-500 group-hover:scale-105"
      />
      <a
        href={page}
        target="_blank"
        rel="noreferrer"
        title={`${credit}, CC BY 4.0`}
        className="absolute bottom-0 right-0 z-10 max-w-full truncate rounded-tl-md bg-black/70 px-2 py-0.5 text-[10px] text-white/80 hover:text-white hover:underline"
      >
        {credit}, CC BY 4.0
      </a>
    </div>
  );
}
