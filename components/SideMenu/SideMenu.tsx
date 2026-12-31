import NavButton from "../Sidebar/NavButton";
import { Globe } from "lucide-react";
import SideModal from "../SideModal";
import { isTasksSection } from "@/lib/navigation/isTasksSection";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useUserProvider } from "@/providers/UserProvder";
import RecentChats from "../Sidebar/RecentChats";
import UnlockPro from "../Sidebar/UnlockPro";
import UserInfo from "../Sidebar/UserInfo";
import Logo from "../Logo";
import { v4 as uuidV4 } from "uuid";
import { useArtistProvider } from "@/providers/ArtistProvider";
import { PointerIcon } from "lucide-react";
import { Button } from "../ui/button";
import AgentsNavItem from "../Sidebar/AgentsNavItem";
import { usePathname } from "next/navigation";
import TasksNavItem from "../Sidebar/TasksNavItem";
import FilesNavItem from "../Sidebar/FilesNavItem";
import CatalogsNavItem from "../Sidebar/CatalogsNavItem";
import MusicNavItem from "../Sidebar/MusicNavItem";
import ArtistsNavItem from "../Sidebar/ArtistsNavItem";

const SideMenu = ({
  isVisible,
  toggleModal,
}: {
  isVisible: boolean;
  toggleModal: () => void;
}) => {
  const { push } = useRouter();
  const pathname = usePathname();
  const { address, isPrepared } = useUserProvider();
  const { selectedArtist, sorted, toggleCreation } = useArtistProvider();
  const hasArtists = sorted.length > 0;
  const isArtistSelected = !!selectedArtist;
  const isAgents = pathname.includes("/agents");
  const isTasks = isTasksSection(pathname);
  const isFiles = pathname.includes("/files");
  const isCatalogs = pathname.includes("/catalogs");
  const isArtists = pathname.includes("/artists");
  const isMusic = pathname.includes("/music");

  const goToItem = (link?: string) => {
    if (isPrepared()) {
      push(`/${link || uuidV4()}`);
      toggleModal();
    }
  };

  const handleArtistSelect = () => {
    if (hasArtists) {
      push("/artists");
    } else {
      // No artists yet, open the artist creation modal
      toggleCreation();
    }
    toggleModal();
  };

  return (
    <SideModal isVisible={isVisible} toggleModal={toggleModal} direction="left">
      <Link
        href="/"
        className="mt-0 shrink-0 hover:opacity-80 transition-opacity duration-200 w-fit"
        aria-label="Home"
      >
        <Logo isExpanded />
      </Link>
      <div className="flex flex-col gap-1 w-full pb-2">
        <Button
          variant="outline"
          className="mt-2 min-h-11 rounded-full border-0 bg-brand-lime text-brand-on-lime hover:bg-brand-lime-hover md:mt-8 cursor-pointer"
          onClick={() => goToItem("chat")}
          aria-label={address ? "Start a new chat" : "Sign in to your account"}
        >
          {address ? "New Chat" : "Sign In"}
        </Button>
        {address && !isArtistSelected && (
          <Button
            variant="outline"
            onClick={handleArtistSelect}
            className="flex gap-3 items-center rounded-xl w-full"
            aria-label={
              hasArtists
                ? "Select your artist from the list"
                : "Add a new artist"
            }
          >
            <PointerIcon className="h-5 w-5" />
            {hasArtists ? "Select Your Artist" : "Add Your Artist"}
          </Button>
        )}
        <div className="flex flex-col gap-1 pt-2">
          <ArtistsNavItem
            isActive={isArtists}
            onClick={() => goToItem("artists")}
          />
          <CatalogsNavItem
            isActive={isCatalogs}
            onClick={() => goToItem("catalogs")}
          />
          <MusicNavItem isActive={isMusic} onClick={() => goToItem("music")} />
          <AgentsNavItem
            isActive={isAgents}
            onClick={() => goToItem("agents")}
          />
          <TasksNavItem isActive={isTasks} onClick={() => goToItem("tasks")} />
          <NavButton
            icon={Globe}
            label="Sites"
            aria-label="View sites"
            isActive={pathname.startsWith("/sites")}
            onClick={() => goToItem("sites")}
          />
          <FilesNavItem isActive={isFiles} onClick={() => goToItem("files")} />
        </div>
      </div>
      {address && <RecentChats toggleModal={toggleModal} />}
      <div className="grow flex flex-col gap-1 md:gap-3 justify-end">
        <UnlockPro isMenuOpen={isVisible} />
        <UserInfo />
      </div>
    </SideModal>
  );
};

export default SideMenu;
