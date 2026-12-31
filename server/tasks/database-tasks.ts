



import ExtensibleMongoDB from 'extensible-mongoose'
import { ERC20DifficultyEraDefinition, ERC20MintDefinition } from '../dbextensions/ERC20DBExtensions'

export default class DatabaseTasks {
    static async deleteDifficultyAndHashrateData(mongoInterface: ExtensibleMongoDB, contractAddress?: string){
        const filter = contractAddress ? { contractAddress } : {}
        await mongoInterface.getModel(ERC20DifficultyEraDefinition).deleteMany(filter)
        await mongoInterface.getModel(ERC20MintDefinition).updateMany(
            { ...filter, hashrate_avg8mint: { $exists: true } },
            { $unset: { hashrate_avg8mint: "", estimatedDifficulty: "", estimatedDifficultyTarget: "" } }
        )
    }
}