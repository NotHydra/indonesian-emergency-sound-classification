export interface ApiResponse<DataType = null> {
    success: boolean;
    status: number;
    message: string;
    data: DataType;
}

export interface ClassificationResult {
    isAmbulance: boolean;
    confidence: number;
    confidencePercent: string;
}
