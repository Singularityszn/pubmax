import styles from "./SocialMediaTiles.module.css";

export default function SocialMediaReview({ tile = false, kind = "Photo" }: { tile?: boolean; kind?: "Photo" | "Video" }) {
  return <p role="status" className={tile ? styles.review : styles.reviewPhoto}>{kind} awaiting review.</p>;
}
