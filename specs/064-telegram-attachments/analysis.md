# Consistency review

T1 must retire the cleanup marker in the same batch as record creation to avoid deleting a committed
object after an ambiguous response. T2 reuses attachment validation and private keys. T3 covers
revocation while uploading and confirms that a normal save never copies a photo to R2.
