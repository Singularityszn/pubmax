import styles from "./SocialMediaTiles.module.css";

export default function SocialPhotoReview({ tile = false }: { tile?: boolean }) {
  return <p role="status" className={tile ? styles.review : styles.reviewPhoto}>Photo awaiting review.</p>;
}
